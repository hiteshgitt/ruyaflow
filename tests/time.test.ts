import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { type Ctx, ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, projectMember, workItemSession } from "@/server/db/schema";
import { ValidationError } from "@/server/services/errors";
import { getPageTime, getProjectTime } from "@/server/services/time";
import {
  addWorkItem,
  getMyRunningTask,
  pauseWorkItem,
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
