import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { type Ctx, ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { notification, projectMember, pushSubscription, workItemSession } from "@/server/db/schema";
import { assignPageRole } from "@/server/services/assignments";
import { reportDefect, updateDefectStatus } from "@/server/services/defects";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { transitionPage } from "@/server/services/gates";
import { getProjectTime } from "@/server/services/time";
import { deliverPush, removePushSubscription, savePushSubscription } from "@/server/services/push";
import {
  addMissedTime,
  getMyRunningTask,
  listMyWork,
  pauseTimer,
  startFromNotification,
  startTimer,
} from "@/server/services/timers";
import { addWorkItem, setWorkItemEstimate } from "@/server/services/work-items";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

const MIN = 60_000;
const ago = (min: number) => new Date(Date.now() - min * MIN);

let orgId: string;
let projectId: string;
let pm: Ctx;
let devLead: Ctx;
let designer: Ctx;

beforeAll(async () => {
  process.env.RUYAFLOW_DISABLE_JOBS = "1";
  orgId = await makeOrg("timers");
  projectId = (await makeProject(orgId, { baselineApproved: true })).id;
  pm = await makeUser(orgId, "project_manager");
  devLead = await makeUser(orgId, "developer");
  designer = await makeUser(orgId, "designer");
  await db.insert(projectMember).values([
    { organizationId: orgId, projectId, userId: devLead.userId, role: "developer", isLead: true },
    { organizationId: orgId, projectId, userId: designer.userId, role: "designer" },
  ]);
});

async function member(role: "developer" | "qa" | "designer") {
  const c = await makeUser(orgId, role);
  await db
    .insert(projectMember)
    .values({ organizationId: orgId, projectId, userId: c.userId, role });
  return c;
}

async function noticeFor(userId: string, kind: string) {
  return db.query.notification.findFirst({
    where: and(eq(notification.userId, userId), eq(notification.kind, kind)),
  });
}

async function openSessions(userId: string) {
  return db
    .select()
    .from(workItemSession)
    .where(and(eq(workItemSession.userId, userId), isNull(workItemSession.endedAt)));
}

describe("work handed over: notices with a one-click timer", () => {
  it("sending a page back from QA tells the developer and stops QA's stage timer", async () => {
    const dev = await member("developer");
    const qa = await member("qa");
    const p = await makePage(orgId, projectId, {
      stage: "qa",
      developerId: dev.userId,
      qaId: qa.userId,
    });
    await startTimer(qa, { kind: "stage", pageId: p.id });
    expect(await openSessions(qa.userId)).toHaveLength(1);

    const r = await transitionPage(pm, p.id, "development", { reason: "Hero overlaps on mobile" });
    expect(r.ok).toBe(true);

    expect(await openSessions(qa.userId)).toHaveLength(0);
    const ended = await db.query.workItemSession.findFirst({
      where: eq(workItemSession.userId, qa.userId),
    });
    expect(ended?.endReason).toBe("done");
    expect(ended?.stage).toBe("qa");

    const n = await noticeFor(dev.userId, "page.sent_back");
    expect(n?.body).toContain("Hero overlaps on mobile");
    expect(n?.startTarget).toEqual({ kind: "stage", pageId: p.id });

    // One click from the notice starts the development timer and marks the notice read.
    await startFromNotification(dev, n?.id ?? "");
    const running = await getMyRunningTask(dev);
    expect(running?.kind).toBe("stage");
    expect(running?.title).toMatch(/^Development · /);
    const read = await noticeFor(dev.userId, "page.sent_back");
    expect(read?.readAt).toBeInstanceOf(Date);

    // Nobody else can use that notice.
    await expect(startFromNotification(qa, n?.id ?? "")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("assigning someone to the stage a page is in hands them the timer", async () => {
    const d = await member("designer");
    const p = await makePage(orgId, projectId, { stage: "design" });
    await assignPageRole(pm, p.id, "designer", d.userId);
    const n = await noticeFor(d.userId, "page.assigned");
    expect(n?.startTarget).toEqual({ kind: "stage", pageId: p.id });

    // Assigned to a later stage: told, but nothing to start yet.
    const q = await member("qa");
    const later = await makePage(orgId, projectId, { stage: "design" });
    await assignPageRole(pm, later.id, "qa", q.userId);
    expect((await noticeFor(q.userId, "page.assigned"))?.startTarget).toBeNull();
  });

  it("reassigning the stage stops the previous holder's stage timer", async () => {
    const a = await member("designer");
    const b = await member("designer");
    const p = await makePage(orgId, projectId, { stage: "design", designerId: a.userId });
    await startTimer(a, { kind: "stage", pageId: p.id });
    await assignPageRole(pm, p.id, "designer", b.userId);
    const s = await db.query.workItemSession.findFirst({
      where: eq(workItemSession.userId, a.userId),
    });
    expect(s?.endReason).toBe("reassign");
  });

  it("only the stage's people can time it", async () => {
    const dev = await member("developer");
    const p = await makePage(orgId, projectId, { stage: "development", developerId: dev.userId });
    await expect(startTimer(designer, { kind: "stage", pageId: p.id })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const done = await makePage(orgId, projectId, { stage: "done" });
    await expect(startTimer(dev, { kind: "stage", pageId: done.id })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});

describe("bug timers", () => {
  it("assignment hands over a bug timer; switching pauses; fixing stops it", async () => {
    const dev = await member("developer");
    const qa = await member("qa");
    const p = await makePage(orgId, projectId, {
      stage: "qa",
      developerId: dev.userId,
      qaId: qa.userId,
    });
    const bug = await reportDefect(qa, p.id, {
      title: "Button cut off",
      severity: "minor",
      assigneeId: dev.userId,
    });
    expect((await noticeFor(dev.userId, "bug.assigned"))?.startTarget).toEqual({
      kind: "bug",
      defectId: bug.id,
    });

    const other = await makePage(orgId, projectId, {
      stage: "development",
      developerId: dev.userId,
    });
    await startTimer(dev, { kind: "stage", pageId: other.id });
    await startTimer(dev, { kind: "bug", defectId: bug.id });
    const sessions = await db
      .select()
      .from(workItemSession)
      .where(eq(workItemSession.userId, dev.userId));
    expect(sessions.find((s) => s.kind === "stage")?.endReason).toBe("switch");
    expect((await getMyRunningTask(dev))?.title).toContain("Button cut off");

    // A developer who isn't the assignee (and isn't QA) can't time it.
    const stranger = await member("developer");
    await expect(startTimer(stranger, { kind: "bug", defectId: bug.id })).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    await updateDefectStatus(dev, bug.id, "fixed");
    expect(await openSessions(dev.userId)).toHaveLength(0);

    // Fixed hands it to QA (the reporter) with a verify timer.
    expect((await noticeFor(qa.userId, "bug.fixed"))?.startTarget).toEqual({
      kind: "bug",
      defectId: bug.id,
    });
    await startTimer(qa, { kind: "bug", defectId: bug.id });
    await pauseTimer(qa);
    expect(await openSessions(qa.userId)).toHaveLength(0);
  });
});

describe("missed time and my work", () => {
  it("adds missed time as manual, flags it to the lead, refuses overlaps and huge ranges", async () => {
    const dev = await member("developer");
    const p = await makePage(orgId, projectId, { stage: "development", developerId: dev.userId });
    const target = { kind: "stage", pageId: p.id } as const;

    await expect(
      addMissedTime(dev, target, { startedAt: ago(120), endedAt: ago(60), reason: " " }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      addMissedTime(dev, target, { startedAt: ago(14 * 60), endedAt: ago(60), reason: "long" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      addMissedTime(dev, target, {
        startedAt: ago(8 * 24 * 60),
        endedAt: ago(8 * 24 * 60 - 30),
        reason: "old",
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    const row = await addMissedTime(dev, target, {
      startedAt: ago(120),
      endedAt: ago(60),
      reason: "Worked offline on the train",
    });
    expect(row.manual).toBe(true);
    expect(row.stage).toBe("development");
    expect((await noticeFor(devLead.userId, "timer.manual_add"))?.body).toContain("not verified");

    await expect(
      addMissedTime(dev, target, { startedAt: ago(90), endedAt: ago(30), reason: "again" }),
    ).rejects.toThrow(/overlaps/);

    const { taskPeople } = await getProjectTime(pm, projectId);
    const mine = taskPeople.find((r) => r.personId === dev.userId);
    expect(mine).toMatchObject({ manualSessions: 1, verifiedMs: 0, noDataMs: 60 * MIN });
    expect(mine?.byKind.stage).toBe(60 * MIN);
  });

  it("lists the stage, bugs and tasks currently on someone's plate", async () => {
    const dev = await member("developer");
    const qa = await member("qa");
    const p = await makePage(orgId, projectId, { stage: "development", developerId: dev.userId });
    const bug = await reportDefect(qa, p.id, {
      title: "Typo",
      severity: "trivial",
      assigneeId: dev.userId,
    });
    const task = await addWorkItem(dev, p.id, { title: "Footer", type: "frontend" });
    const work = await listMyWork(dev);
    expect(work.map((w) => w.kind).sort()).toEqual(["bug", "stage", "task"]);
    expect(work.find((w) => w.kind === "task")?.blockedReason).toBe("Add an estimate first");
    await setWorkItemEstimate(dev, task.id, 30);
    expect((await listMyWork(dev)).find((w) => w.kind === "task")?.blockedReason).toBeNull();
    expect(work.find((w) => w.kind === "bug")?.target).toEqual({ kind: "bug", defectId: bug.id });
  });
});

describe("desktop push", () => {
  it("sends each notice to the recipient's browsers and drops dead endpoints", async () => {
    const dev = await member("developer");
    const p = await makePage(orgId, projectId, { stage: "development" });
    await savePushSubscription(dev, {
      endpoint: `https://push.example/${dev.userId}/live`,
      keys: { p256dh: "p", auth: "a" },
    });
    await savePushSubscription(dev, {
      endpoint: `https://push.example/${dev.userId}/gone`,
      keys: { p256dh: "p", auth: "a" },
    });
    await assignPageRole(pm, p.id, "developer", dev.userId);
    const n = await noticeFor(dev.userId, "page.assigned");
    if (!n) throw new Error("no notice");

    const sent: { endpoint: string; payload: Record<string, unknown> }[] = [];
    const found = await deliverPush([n.id], async (sub, payload) => {
      if (sub.endpoint.endsWith("/gone"))
        throw Object.assign(new Error("gone"), { statusCode: 410 });
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    });
    expect(found).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({ id: n.id, canStart: true, title: n.title });
    const subs = await db
      .select()
      .from(pushSubscription)
      .where(eq(pushSubscription.userId, dev.userId));
    expect(subs.map((s) => s.endpoint)).toEqual([`https://push.example/${dev.userId}/live`]);

    // Already pushed: not sent twice.
    expect(await deliverPush([n.id], async () => {})).toBe(0);
  });

  it("refuses non-https endpoints and only removes your own subscription", async () => {
    const a = await member("developer");
    const b = await member("developer");
    await expect(
      savePushSubscription(a, {
        endpoint: "http://insecure.example/x",
        keys: { p256dh: "p", auth: "a" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    const endpoint = `https://push.example/${a.userId}/mine`;
    await savePushSubscription(a, { endpoint, keys: { p256dh: "p", auth: "a" } });
    await removePushSubscription(b, endpoint);
    expect(
      await db.query.pushSubscription.findFirst({ where: eq(pushSubscription.endpoint, endpoint) }),
    ).toBeTruthy();
  });
});
