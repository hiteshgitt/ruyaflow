import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { type Ctx, ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, notification, projectMember, workItemSession } from "@/server/db/schema";
import { ValidationError } from "@/server/services/errors";
import { getPageTime, getProjectTime } from "@/server/services/time";
import {
  addWorkItem,
  adjustWorkItemSession,
  assignWorkItem,
  getMyRunningTask,
  pauseWorkItem,
  recordHeartbeat,
  stopIdleSessions,
  setWorkItemEstimate,
  setWorkItemState,
  startWorkItem,
} from "@/server/services/work-items";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

const d = (day: number) => new Date(Date.UTC(2026, 9, day));
const DAY = 86_400_000;

let orgId: string;
let projectId: string;
let pm: Ctx;
let dev: Ctx;
let lead: Ctx;
let designerA: Ctx;
let designerB: Ctx;
let client: Ctx;

beforeAll(async () => {
  process.env.RUYAFLOW_DISABLE_JOBS = "1";
  orgId = await makeOrg("time");
  projectId = (await makeProject(orgId, { baselineApproved: true })).id;
  pm = await makeUser(orgId, "project_manager");
  dev = await makeUser(orgId, "developer");
  lead = await makeUser(orgId, "developer");
  designerA = await makeUser(orgId, "designer");
  designerB = await makeUser(orgId, "designer");
  client = await makeUser(orgId, "client_reviewer");
  await db.insert(projectMember).values([
    ...[dev, designerA, designerB, client].map((c) => ({
      organizationId: orgId,
      projectId,
      userId: c.userId,
      role: c.role,
    })),
    {
      organizationId: orgId,
      projectId,
      userId: lead.userId,
      role: "developer",
      isLead: true,
    },
  ]);
});

async function event(pageId: string, at: Date, action: string, before: unknown, after: unknown) {
  await db.insert(auditEvent).values({
    organizationId: orgId,
    projectId,
    pageId,
    actorType: "user",
    actorId: pm.userId,
    entity: "page",
    entityId: pageId,
    action,
    before,
    after,
    createdAt: at,
  });
}

describe("task sessions, estimate gate and switch", () => {
  it("refuses Start without an estimate", async () => {
    const p = await makePage(orgId, projectId, { stage: "development" });
    const w = await addWorkItem(dev, p.id, { title: "Hero", type: "frontend" });
    await expect(startWorkItem(dev, w.id)).rejects.toBeInstanceOf(ValidationError);
  });

  it("estimate notifies the lead; Start opens a session; Pause closes it", async () => {
    const p = await makePage(orgId, projectId, { stage: "development" });
    const w = await addWorkItem(dev, p.id, { title: "Hero", type: "frontend" });
    await setWorkItemEstimate(dev, w.id, 90);
    const notice = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, w.id), eq(auditEvent.action, "work_item.estimate")),
    });
    expect(notice?.actorId).toBe(dev.userId);

    await startWorkItem(dev, w.id);
    const running = await getMyRunningTask(dev);
    expect(running?.workItemId).toBe(w.id);
    expect(running?.estimateMinutes).toBe(90);

    const open = await db.query.workItemSession.findFirst({
      where: and(eq(workItemSession.workItemId, w.id), isNull(workItemSession.endedAt)),
    });
    expect(open?.userId).toBe(dev.userId);

    await pauseWorkItem(dev, w.id);
    expect(await getMyRunningTask(dev)).toBeNull();
    const closed = await db.query.workItemSession.findFirst({
      where: eq(workItemSession.id, open!.id),
    });
    expect(closed?.endReason).toBe("pause");
    expect(closed?.endedAt).toBeInstanceOf(Date);

    await startWorkItem(dev, w.id);
    await setWorkItemState(dev, w.id, "done");
    const doneOpen = await db.query.workItemSession.findFirst({
      where: and(eq(workItemSession.workItemId, w.id), isNull(workItemSession.endedAt)),
    });
    expect(doneOpen).toBeUndefined();
    const { tasks } = await getPageTime(pm, p.id);
    expect(tasks.find((t) => t.id === w.id)?.timing.state).toBe("finished");
  });

  it("starting another task auto-pauses the current one", async () => {
    const p = await makePage(orgId, projectId, { stage: "development" });
    const a = await addWorkItem(dev, p.id, { title: "A", type: "frontend" });
    const b = await addWorkItem(dev, p.id, { title: "B", type: "frontend" });
    await setWorkItemEstimate(dev, a.id, 30);
    await setWorkItemEstimate(dev, b.id, 30);
    await startWorkItem(dev, a.id);
    await startWorkItem(dev, b.id);

    const aSessions = await db
      .select()
      .from(workItemSession)
      .where(eq(workItemSession.workItemId, a.id));
    expect(aSessions).toHaveLength(1);
    expect(aSessions[0]?.endReason).toBe("switch");
    expect(aSessions[0]?.endedAt).toBeInstanceOf(Date);

    const running = await getMyRunningTask(dev);
    expect(running?.workItemId).toBe(b.id);
  });

  it("a task ticked without Start has no known active duration", async () => {
    const p = await makePage(orgId, projectId, { stage: "development" });
    const w = await addWorkItem(dev, p.id, { title: "Footer", type: "frontend" });
    await setWorkItemState(dev, w.id, "done");
    const { tasks } = await getPageTime(pm, p.id);
    expect(tasks.find((t) => t.id === w.id)?.timing).toEqual({ state: "finished_unknown_start" });
  });

  it("out-of-scope tasks can't be started, and only the implementation side starts tasks", async () => {
    const p = await makePage(orgId, projectId, { stage: "development" });
    const w = await addWorkItem(dev, p.id, { title: "Map", type: "integration" });
    await setWorkItemEstimate(dev, w.id, 20);
    await expect(startWorkItem(designerA, w.id)).rejects.toBeInstanceOf(ForbiddenError);
    await setWorkItemState(dev, w.id, "excluded", "Dropped");
    await expect(startWorkItem(dev, w.id)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("time on page from the audit log", () => {
  it("splits stages, credits whoever held the slot and counts rework", async () => {
    const p = await makePage(orgId, projectId, {
      stage: "development",
      createdAt: d(1),
      designerId: designerB.userId,
      developerId: dev.userId,
    });
    await event(p.id, d(3), "stage.advance", { stage: "design" }, { stage: "development" });
    await event(
      p.id,
      d(4),
      "page.assign_role",
      { slot: "designer", userId: designerA.userId },
      { slot: "designer", userId: designerB.userId },
    );
    await event(p.id, d(5), "stage.rework", { stage: "development" }, { stage: "design" });
    await event(p.id, d(6), "stage.advance", { stage: "design" }, { stage: "development" });

    const { timeline } = await getPageTime(pm, p.id, d(8));
    expect(timeline.spans.map((s) => [s.stage, s.personId, s.ms / DAY, s.viaRework])).toEqual([
      ["design", designerA.userId, 2, false],
      ["development", dev.userId, 2, false],
      ["design", designerB.userId, 1, true],
      ["development", dev.userId, 2, false],
    ]);
    expect(timeline.totals.design).toEqual({ ms: 3 * DAY, visits: 2 });
    expect(timeline.reworkRounds).toBe(1);
    expect(timeline.finishedAt).toBeNull();
    expect(timeline.elapsedMs).toBe(7 * DAY);

    const project = await getProjectTime(pm, projectId, d(8));
    const a = project.people.find((r) => r.personId === designerA.userId && r.stage === "design");
    expect(a).toMatchObject({
      pagesFinished: 1,
      avgMsPerPage: 2 * DAY,
      pagesInProgress: 0,
      reworkStretches: 0,
    });
    const b = project.people.find((r) => r.personId === designerB.userId && r.stage === "design");
    expect(b).toMatchObject({ pagesFinished: 1, reworkStretches: 1 });
    const devRow = project.people.find(
      (r) => r.personId === dev.userId && r.stage === "development",
    );
    expect(devRow?.pagesInProgress).toBeGreaterThanOrEqual(1);
  });

  it("stops the clock when the page is done", async () => {
    const p = await makePage(orgId, projectId, { stage: "done", createdAt: d(1) });
    await event(p.id, d(2), "stage.advance", { stage: "design" }, { stage: "development" });
    await event(p.id, d(3), "stage.advance", { stage: "development" }, { stage: "qa" });
    await event(p.id, d(4), "stage.advance", { stage: "qa" }, { stage: "internal_review" });
    await event(p.id, d(5), "stage.advance", { stage: "internal_review" }, { stage: "done" });
    const { timeline } = await getPageTime(pm, p.id, d(20));
    expect(timeline.finishedAt).toEqual(d(5));
    expect(timeline.elapsedMs).toBe(4 * DAY);
  });

  it("is internal: clients can't see it and only PMs see the project view", async () => {
    const p = await makePage(orgId, projectId);
    await expect(getPageTime(client, p.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getPageTime(dev, p.id)).resolves.toBeTruthy();
    await expect(getProjectTime(dev, projectId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("proof of work: heartbeats, idle stop, corrections", () => {
  const MIN = 60_000;
  const ago = (min: number, from = new Date()) => new Date(from.getTime() - min * MIN);

  async function freshDev() {
    const c = await makeUser(orgId, "developer");
    await db
      .insert(projectMember)
      .values({ organizationId: orgId, projectId, userId: c.userId, role: "developer" });
    return c;
  }

  async function runningTask(who: Ctx, title = "Task") {
    const p = await makePage(orgId, projectId, { stage: "development" });
    const w = await addWorkItem(who, p.id, { title, type: "frontend" });
    await setWorkItemEstimate(who, w.id, 120);
    await startWorkItem(who, w.id);
    const s = await db.query.workItemSession.findFirst({
      where: and(eq(workItemSession.workItemId, w.id), isNull(workItemSession.endedAt)),
    });
    if (!s) throw new Error("no session");
    return { p, w, s };
  }

  /** Pretend the session started `min` minutes ago (and was last seen at `aliveMin` ago). */
  async function backdate(sessionId: string, min: number, aliveMin: number | null = null) {
    await db
      .update(workItemSession)
      .set({ startedAt: ago(min), lastAliveAt: aliveMin === null ? null : ago(aliveMin) })
      .where(eq(workItemSession.id, sessionId));
  }

  it("an active heartbeat adds verified time and records the source", async () => {
    const me = await freshDev();
    const { w, s } = await runningTask(me);
    await backdate(s.id, 1);
    const running = await recordHeartbeat(me, { signal: "active", source: "system" });
    expect(running?.activitySource).toBe("system");
    const row = await db.query.workItemSession.findFirst({ where: eq(workItemSession.id, s.id) });
    expect(row?.heartbeatCount).toBe(1);
    expect(row?.verifiedMs).toBeGreaterThanOrEqual(59 * 1000);
    expect(row?.verifiedMs).toBeLessThanOrEqual(65 * 1000);

    // An idle beat is recorded but adds nothing and doesn't refresh presence.
    const before = row?.lastAliveAt;
    await recordHeartbeat(me, { signal: "idle", source: "system" });
    const after = await db.query.workItemSession.findFirst({ where: eq(workItemSession.id, s.id) });
    expect(after?.heartbeatCount).toBe(2);
    expect(after?.lastAliveAt).toEqual(before);
    await pauseWorkItem(me, w.id);
  });

  it("a forgotten timer stops at the last activity, audited as automation, person told", async () => {
    const me = await freshDev();
    const { w, s } = await runningTask(me, "Forgotten");
    await backdate(s.id, 3 * 60, 2 * 60 + 30); // started 3 h ago, last seen 2.5 h ago
    const stopped = await stopIdleSessions(new Date());
    expect(stopped).toBeGreaterThanOrEqual(1);

    const row = await db.query.workItemSession.findFirst({ where: eq(workItemSession.id, s.id) });
    expect(row?.endReason).toBe("idle");
    expect(row?.endedAt).toEqual(row?.lastAliveAt);
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, w.id), eq(auditEvent.action, "work_item.idle_stop")),
    });
    expect(audit?.actorType).toBe("automation");
    const told = await db.query.notification.findFirst({
      where: and(eq(notification.userId, me.userId), eq(notification.kind, "timer.idle_stop")),
    });
    expect(told).toBeTruthy();
    expect(await getMyRunningTask(me)).toBeNull();
  });

  it("a late heartbeat can't revive away time, and Pause on a stale timer ends at last activity", async () => {
    const me = await freshDev();
    const a = await runningTask(me, "Late beat");
    await backdate(a.s.id, 60, 40);
    expect(await recordHeartbeat(me, { signal: "active", source: "tab" })).toBeNull();
    const rowA = await db.query.workItemSession.findFirst({
      where: eq(workItemSession.id, a.s.id),
    });
    expect(rowA?.endReason).toBe("idle");
    expect(rowA?.verifiedMs).toBe(0);

    const b = await runningTask(me, "Late pause");
    await backdate(b.s.id, 60, 45);
    await pauseWorkItem(me, b.w.id);
    const rowB = await db.query.workItemSession.findFirst({
      where: eq(workItemSession.id, b.s.id),
    });
    expect(rowB?.endReason).toBe("idle");
    expect(rowB?.endedAt).toEqual(rowB?.lastAliveAt);
  });

  it("reassigning a task stops the previous person's running clock", async () => {
    const a = await freshDev();
    const b = await freshDev();
    const { w, s } = await runningTask(a, "Handover");
    await assignWorkItem(lead, w.id, b.userId);
    const row = await db.query.workItemSession.findFirst({ where: eq(workItemSession.id, s.id) });
    expect(row?.endReason).toBe("reassign");
    expect(row?.endedAt).toBeInstanceOf(Date);
    expect(await getMyRunningTask(a)).toBeNull();
  });

  it("credits each session to the person who ran it", async () => {
    const a = await freshDev();
    const b = await freshDev();
    const { w, s } = await runningTask(a, "Shared");
    // One anchor for every timestamp: separate clock reads can differ by a millisecond.
    const t0 = new Date();
    await pauseWorkItem(a, w.id);
    await db
      .update(workItemSession)
      .set({ startedAt: ago(90, t0), endedAt: ago(60, t0) })
      .where(eq(workItemSession.id, s.id));
    await startWorkItem(b, w.id);
    await pauseWorkItem(b, w.id);
    await db
      .update(workItemSession)
      .set({ startedAt: ago(50, t0), endedAt: ago(40, t0) })
      .where(and(eq(workItemSession.workItemId, w.id), eq(workItemSession.userId, b.userId)));

    const { taskPeople } = await getProjectTime(pm, projectId);
    const ra = taskPeople.find((r) => r.personId === a.userId);
    const rb = taskPeople.find((r) => r.personId === b.userId);
    expect(ra?.clockedMs).toBe(30 * MIN);
    expect(rb?.clockedMs).toBe(10 * MIN);
    // No heartbeats were sent: unknown, not unverified.
    expect(ra).toMatchObject({ verifiedMs: 0, unverifiedMs: 0, noDataMs: 30 * MIN });
  });

  it("people correct their own closed sessions with a reason; the lead is told", async () => {
    const me = await freshDev();
    const other = await freshDev();
    const { w, s } = await runningTask(me, "Correct me");
    await pauseWorkItem(me, w.id);
    await db
      .update(workItemSession)
      .set({ startedAt: ago(5 * 60), endedAt: ago(60) })
      .where(eq(workItemSession.id, s.id));
    const original = ago(60);

    await expect(
      adjustWorkItemSession(me, s.id, { endedAt: ago(3 * 60), reason: " " }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      adjustWorkItemSession(other, s.id, { endedAt: ago(3 * 60), reason: "not mine" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      adjustWorkItemSession(me, s.id, { endedAt: ago(6 * 60), reason: "before start" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      adjustWorkItemSession(me, s.id, { endedAt: new Date(Date.now() + 60 * MIN), reason: "x" }),
    ).rejects.toBeInstanceOf(ValidationError);

    await adjustWorkItemSession(me, s.id, { endedAt: ago(3 * 60), reason: "Forgot to pause" });
    const row = await db.query.workItemSession.findFirst({ where: eq(workItemSession.id, s.id) });
    expect(row?.adjustReason).toBe("Forgot to pause");
    expect(row?.adjustedById).toBe(me.userId);
    expect(Math.abs((row?.originalEndedAt?.getTime() ?? 0) - original.getTime())).toBeLessThan(
      5000,
    );
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, w.id), eq(auditEvent.action, "work_item.session_adjust")),
    });
    expect(audit?.reason).toBe("Forgot to pause");
    const told = await db.query.notification.findFirst({
      where: and(
        eq(notification.userId, lead.userId),
        eq(notification.kind, "work_item.session_adjust"),
      ),
    });
    expect(told).toBeTruthy();

    // A second correction keeps the very first original end.
    await adjustWorkItemSession(me, s.id, { endedAt: ago(2 * 60), reason: "Actually 2 pm" });
    const again = await db.query.workItemSession.findFirst({ where: eq(workItemSession.id, s.id) });
    expect(again?.originalEndedAt).toEqual(row?.originalEndedAt);
  });

  it("refuses a correction that would overlap the person's next session", async () => {
    const me = await freshDev();
    const first = await runningTask(me, "First");
    await pauseWorkItem(me, first.w.id);
    await db
      .update(workItemSession)
      .set({ startedAt: ago(120), endedAt: ago(100) })
      .where(eq(workItemSession.id, first.s.id));
    const second = await runningTask(me, "Second");
    await pauseWorkItem(me, second.w.id);
    await db
      .update(workItemSession)
      .set({ startedAt: ago(90), endedAt: ago(80) })
      .where(eq(workItemSession.id, second.s.id));
    await expect(
      adjustWorkItemSession(me, first.s.id, { endedAt: ago(85), reason: "Worked longer" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
