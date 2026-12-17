import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  approval,
  artifact,
  artifactVersion,
  auditEvent,
  notification,
  page,
  projectMember,
  workItem,
  workItemSession,
} from "@/server/db/schema";
import {
  completeChangeRequest,
  createChangeRequest,
  decideChangeRequest,
  estimateChangeRequest,
  listChangeRequests,
  updateChangeRequest,
} from "@/server/services/change-requests";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

vi.mock("@/server/mailer", () => ({ sendMail: vi.fn(async () => {}) }));

let orgId: string;
let pm: Ctx;
let ba: Ctx;
let dev: Ctx;
let designer: Ctx;

async function join(ctx: Ctx, projectId: string) {
  await db
    .insert(projectMember)
    .values({ organizationId: orgId, projectId, userId: ctx.userId, role: ctx.role });
}

async function setup() {
  const p = await makeProject(orgId);
  for (const c of [ba, dev, designer]) await join(c, p.id);
  const home = await makePage(orgId, p.id, {
    name: "Home",
    designerId: designer.userId,
    developerId: dev.userId,
  });
  const about = await makePage(orgId, p.id, { name: "About", developerId: dev.userId });
  return { projectId: p.id, home, about };
}

const base = (pageIds: string[]) => ({
  title: "Add a pricing table to the hero",
  type: "development" as const,
  source: "client" as const,
  requestedByName: "Priya (client) on the 12 Dec call",
  pageIds,
});

beforeAll(async () => {
  orgId = await makeOrg("change-requests");
  pm = await makeUser(orgId, "project_manager");
  ba = await makeUser(orgId, "business_analyst");
  dev = await makeUser(orgId, "developer");
  designer = await makeUser(orgId, "designer");
});

describe("change requests", () => {
  it("BA logs a request with sequential keys; developers can read but not log", async () => {
    const { projectId, home } = await setup();
    const a = await createChangeRequest(ba, projectId, base([home.id]));
    const b = await createChangeRequest(pm, projectId, { ...base([]), title: "Second" });
    expect([a.key, b.key]).toEqual(["CR-001", "CR-002"]);
    expect(a.status).toBe("open");
    await expect(createChangeRequest(dev, projectId, base([]))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const list = await listChangeRequests(dev, projectId);
    expect(list.rows.map((r) => r.key)).toEqual(["CR-002", "CR-001"]);
    expect(list.can).toEqual({ write: false, authorize: false });
    expect(list.rows[1]?.pages.map((p) => p.name)).toEqual(["Home"]);
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, a.id), eq(auditEvent.action, "change_request.create")),
    });
    expect(audit?.actorId).toBe(ba.userId);
  });

  it("refuses pages from another project", async () => {
    const { projectId } = await setup();
    const other = await setup();
    await expect(createChangeRequest(ba, projectId, base([other.home.id]))).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("can't be authorized without an estimate and pages; rejecting needs a reason", async () => {
    const { projectId, home } = await setup();
    const noPages = await createChangeRequest(ba, projectId, base([]), {
      estimateMinutes: 60,
      billable: true,
    });
    await expect(decideChangeRequest(pm, noPages.id, "authorized")).rejects.toThrow(
      /affected page/,
    );
    const cr = await createChangeRequest(ba, projectId, base([home.id]));
    await expect(decideChangeRequest(pm, cr.id, "authorized")).rejects.toThrow(/estimate/);
    await expect(decideChangeRequest(ba, cr.id, "rejected", "No")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(decideChangeRequest(pm, cr.id, "rejected", " ")).rejects.toThrow(/why/);
    await decideChangeRequest(pm, cr.id, "rejected", "Out of budget this phase");
    await expect(
      estimateChangeRequest(ba, cr.id, { estimateMinutes: 30, billable: true }),
    ).rejects.toThrow(/locked/);
    await expect(updateChangeRequest(ba, cr.id, base([]))).rejects.toThrow(/only open/);
    const row = (await listChangeRequests(pm, projectId)).rows.find((r) => r.id === cr.id);
    expect(row).toMatchObject({ status: "rejected", decisionReason: "Out of budget this phase" });
    // The requester hears about the decision.
    const notice = await db.query.notification.findFirst({
      where: and(
        eq(notification.userId, ba.userId),
        eq(notification.kind, "change_request.rejected"),
      ),
    });
    expect(notice?.title).toMatch(/rejected/);
  });

  it("authorizing creates an assigned task per page, and time on them counts as actual", async () => {
    const { projectId, home, about } = await setup();
    const cr = await createChangeRequest(ba, projectId, base([home.id, about.id]));
    await estimateChangeRequest(ba, cr.id, {
      estimateMinutes: 180,
      scheduleImpactDays: 2,
      billable: true,
      impact: "Hero layout and pricing API",
    });
    expect(await decideChangeRequest(pm, cr.id, "authorized")).toEqual({ tasks: 2 });

    const tasks = await db.query.workItem.findMany({ where: eq(workItem.changeRequestId, cr.id) });
    expect(tasks.map((t) => [t.pageId, t.assigneeId, t.type]).sort()).toEqual(
      [
        [home.id, dev.userId, "frontend"],
        [about.id, dev.userId, "frontend"],
      ].sort(),
    );
    expect(tasks[0]?.title).toMatch(/^CR-001: Add a pricing table/);
    const assigned = await db.query.notification.findMany({
      where: and(eq(notification.userId, dev.userId), eq(notification.kind, "work_item.assigned")),
    });
    expect(assigned.length).toBeGreaterThanOrEqual(2);

    // 90 minutes clocked on one task, 60 of them backed by activity heartbeats.
    const [t1, t2] = tasks;
    if (!t1 || !t2) throw new Error("tasks missing");
    const start = new Date(Date.now() - 2 * 3600_000);
    await db.insert(workItemSession).values({
      organizationId: orgId,
      pageId: t1.pageId,
      workItemId: t1.id,
      userId: dev.userId,
      startedAt: start,
      endedAt: new Date(start.getTime() + 90 * 60_000),
      verifiedMs: 60 * 60_000,
    });

    await expect(completeChangeRequest(pm, cr.id)).rejects.toThrow(/2 tasks are still open/);
    await db.update(workItem).set({ done: true }).where(eq(workItem.changeRequestId, cr.id));
    await completeChangeRequest(pm, cr.id);

    const list = await listChangeRequests(pm, projectId);
    const row = list.rows.find((r) => r.id === cr.id);
    expect(row).toMatchObject({
      status: "done",
      estimateMinutes: 180,
      actualMinutes: 90,
      verifiedMinutes: 60,
      tasks: { done: 2, total: 2 },
      estimatedBy: expect.any(String),
      decidedBy: expect.any(String),
    });
    expect(list.totals).toMatchObject({
      done: 1,
      billableEstimateMin: 180,
      billableActualMin: 90,
      scheduleImpactDays: 2,
    });
  });

  it("design changes go to the page's designer; content changes stay unassigned", async () => {
    const { projectId, home } = await setup();
    for (const [type, expected] of [
      ["design", designer.userId],
      ["content", null],
    ] as const) {
      const cr = await createChangeRequest(
        ba,
        projectId,
        { ...base([home.id]), type },
        {
          estimateMinutes: 30,
          billable: false,
        },
      );
      await decideChangeRequest(pm, cr.id, "authorized");
      const [t] = await db.query.workItem.findMany({ where: eq(workItem.changeRequestId, cr.id) });
      expect(t?.assigneeId ?? null).toBe(expected);
    }
  });

  it("lists sign-offs standing on affected pages, which the change may send back to review", async () => {
    const { projectId, home } = await setup();
    const [a] = await db
      .insert(artifact)
      .values({ organizationId: orgId, pageId: home.id, kind: "design", title: "Figma" })
      .returning();
    if (!a) throw new Error("artifact");
    const [v] = await db
      .insert(artifactVersion)
      .values({ organizationId: orgId, artifactId: a.id, version: 1, url: "https://figma.com/x" })
      .returning();
    if (!v) throw new Error("version");
    await db.insert(approval).values({
      organizationId: orgId,
      pageId: home.id,
      scope: "design",
      decision: "approved",
      artifactVersionId: v.id,
      reviewerId: ba.userId,
    });
    await createChangeRequest(ba, projectId, base([home.id]));
    const [row] = (await listChangeRequests(pm, projectId)).rows;
    expect(row?.standingApprovals).toEqual([{ pageKey: home.key, scope: "design" }]);
  });

  it("is invisible across organizations", async () => {
    const { projectId, home } = await setup();
    const cr = await createChangeRequest(ba, projectId, base([home.id]));
    const otherOrg = await makeOrg("cr-other");
    const outsider = await makeUser(otherOrg, "project_manager");
    await expect(listChangeRequests(outsider, projectId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(createChangeRequest(outsider, projectId, base([]))).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      estimateChangeRequest(outsider, cr.id, { estimateMinutes: 1, billable: true }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(decideChangeRequest(outsider, cr.id, "rejected", "x")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(completeChangeRequest(outsider, cr.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateChangeRequest(outsider, cr.id, base([]))).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const still = await db.query.page.findFirst({ where: eq(page.id, home.id) });
    expect(still?.id).toBe(home.id);
  });
});
