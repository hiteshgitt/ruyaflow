import "server-only";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  CR_PROBLEM_MESSAGE,
  CR_TASK,
  type CrTotals,
  crDecisionProblem,
  crTotals,
} from "@/lib/change-requests";
import { segmentMs } from "@/lib/time";
import { type Ctx, assertCan, can, isInternal } from "@/server/auth/permissions";
import { type Tx, db } from "@/server/db";
import {
  approval,
  changeRequest,
  changeRequestPage,
  page,
  project,
  user,
  workItem,
  workItemSession,
} from "@/server/db/schema";
import type {
  ApprovalScope,
  ChangeRequestSource,
  ChangeRequestStatus,
  ChangeRequestType,
  Stage,
} from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { notify } from "./notifications";

export type CrInput = {
  title: string;
  type: ChangeRequestType;
  source: ChangeRequestSource;
  description?: string | null;
  requestedByName?: string | null;
  pageIds: string[];
};

export type CrEstimate = {
  estimateMinutes: number;
  scheduleImpactDays?: number | null;
  billable: boolean;
  impact?: string | null;
};

const text = (v: string | null | undefined, max: number, label: string) => {
  const t = v?.trim() || null;
  if (t && t.length > max)
    throw new ValidationError(`${label} is too long (max ${max} characters)`);
  return t;
};

function cleanInput(input: CrInput) {
  const title = text(input.title, 200, "Title");
  if (!title) throw new ValidationError("Describe the change in a short title");
  return {
    title,
    type: input.type,
    source: input.source,
    description: text(input.description, 4000, "Description"),
    requestedByName: text(input.requestedByName, 200, "Requested by"),
    pageIds: [...new Set(input.pageIds)],
  };
}

function cleanEstimate(e: CrEstimate) {
  if (!Number.isInteger(e.estimateMinutes) || e.estimateMinutes < 0 || e.estimateMinutes > 100_000)
    throw new ValidationError("Enter the estimate in hours, e.g. 1.5");
  const days = e.scheduleImpactDays ?? null;
  if (days !== null && (!Number.isInteger(days) || days < 0 || days > 365))
    throw new ValidationError("Schedule impact must be 0–365 days");
  return {
    estimateMinutes: e.estimateMinutes,
    scheduleImpactDays: days,
    billable: e.billable,
    impact: text(e.impact, 2000, "Impact notes"),
  };
}

async function assertPagesInProject(tx: Tx, ctx: Ctx, projectId: string, pageIds: string[]) {
  if (pageIds.length === 0) return;
  const found = await tx
    .select({ id: page.id })
    .from(page)
    .where(
      and(
        eq(page.organizationId, ctx.organizationId),
        eq(page.projectId, projectId),
        inArray(page.id, pageIds),
      ),
    );
  if (found.length !== pageIds.length) throw new ValidationError("Pick pages from this project");
}

async function setPages(tx: Tx, ctx: Ctx, crId: string, pageIds: string[]) {
  await tx.delete(changeRequestPage).where(eq(changeRequestPage.changeRequestId, crId));
  if (pageIds.length > 0)
    await tx.insert(changeRequestPage).values(
      pageIds.map((pageId) => ({
        organizationId: ctx.organizationId,
        changeRequestId: crId,
        pageId,
      })),
    );
}

/** Lock one request in the caller's org and resolve project permissions. */
async function lockCr(tx: Tx, ctx: Ctx, crId: string) {
  const [cr] = await tx
    .select()
    .from(changeRequest)
    .where(and(eq(changeRequest.id, crId), eq(changeRequest.organizationId, ctx.organizationId)))
    .for("update");
  if (!cr) throw new NotFoundError("Change request");
  const scoped = await projectCtx(ctx, cr.projectId);
  if (!isInternal(scoped)) throw new NotFoundError("Change request");
  const pages = await tx
    .select({ pageId: changeRequestPage.pageId })
    .from(changeRequestPage)
    .where(eq(changeRequestPage.changeRequestId, cr.id));
  return { cr, scoped, pageIds: pages.map((p) => p.pageId) };
}

/** Log a change request (BA/PM). Optionally estimated straight away. */
export async function createChangeRequest(
  ctx: Ctx,
  projectId: string,
  input: CrInput,
  estimate?: CrEstimate | null,
) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "change:write");
  return db.transaction((tx) => insertChangeRequest(tx, scoped, projectId, input, estimate));
}

/**
 * Insert a change request inside the caller's transaction. The caller has already resolved
 * `scoped` for this project and checked `change:write`.
 */
export async function insertChangeRequest(
  tx: Tx,
  scoped: Ctx,
  projectId: string,
  input: CrInput,
  estimate?: CrEstimate | null,
) {
  const v = cleanInput(input);
  const e = estimate ? cleanEstimate(estimate) : null;
  await assertPagesInProject(tx, scoped, projectId, v.pageIds);
  const [counter] = await tx
    .update(project)
    .set({ nextChangeNumber: sql`${project.nextChangeNumber} + 1` })
    .where(and(eq(project.id, projectId), eq(project.organizationId, scoped.organizationId)))
    .returning({ next: project.nextChangeNumber });
  if (!counter) throw new NotFoundError("Project");
  const key = `CR-${String(counter.next - 1).padStart(3, "0")}`;
  const now = new Date();
  const [cr] = await tx
    .insert(changeRequest)
    .values({
      organizationId: scoped.organizationId,
      projectId,
      key,
      title: v.title,
      type: v.type,
      source: v.source,
      description: v.description,
      requestedByName: v.requestedByName,
      requestedById: scoped.userId,
      ...(e ? { ...e, estimatedById: scoped.userId, estimatedAt: now } : {}),
    })
    .returning();
  if (!cr) throw new Error("Insert failed");
  await setPages(tx, scoped, cr.id, v.pageIds);
  await recordAudit(tx, scoped, {
    entity: "change_request",
    entityId: cr.id,
    action: "change_request.create",
    projectId,
    after: { key, ...v, estimate: e },
  });
  return cr;
}

/** Edit what was asked and which pages it touches — only while still open. */
export async function updateChangeRequest(ctx: Ctx, crId: string, input: CrInput) {
  const v = cleanInput(input);
  return db.transaction(async (tx) => {
    const { cr, scoped, pageIds } = await lockCr(tx, ctx, crId);
    assertCan(scoped, "change:write");
    if (cr.status !== "open")
      throw new ValidationError(`${cr.key} is ${cr.status}; only open requests can be edited`);
    await assertPagesInProject(tx, ctx, cr.projectId, v.pageIds);
    await tx
      .update(changeRequest)
      .set({
        title: v.title,
        type: v.type,
        source: v.source,
        description: v.description,
        requestedByName: v.requestedByName,
        updatedAt: new Date(),
      })
      .where(eq(changeRequest.id, cr.id));
    await setPages(tx, ctx, cr.id, v.pageIds);
    await recordAudit(tx, scoped, {
      entity: "change_request",
      entityId: cr.id,
      action: "change_request.update",
      projectId: cr.projectId,
      before: {
        title: cr.title,
        type: cr.type,
        source: cr.source,
        description: cr.description,
        requestedByName: cr.requestedByName,
        pageIds,
      },
      after: v,
    });
  });
}

/** Record the impact: hours, schedule days, billable. Required before the PM can decide. */
export async function estimateChangeRequest(ctx: Ctx, crId: string, estimate: CrEstimate) {
  const e = cleanEstimate(estimate);
  return db.transaction(async (tx) => {
    const { cr, scoped } = await lockCr(tx, ctx, crId);
    assertCan(scoped, "change:write");
    if (cr.status !== "open")
      throw new ValidationError(`${cr.key} is ${cr.status}; the estimate is locked once decided`);
    await tx
      .update(changeRequest)
      .set({ ...e, estimatedById: ctx.userId, estimatedAt: new Date(), updatedAt: new Date() })
      .where(eq(changeRequest.id, cr.id));
    await recordAudit(tx, scoped, {
      entity: "change_request",
      entityId: cr.id,
      action: "change_request.estimate",
      projectId: cr.projectId,
      before: {
        estimateMinutes: cr.estimateMinutes,
        scheduleImpactDays: cr.scheduleImpactDays,
        billable: cr.billable,
        impact: cr.impact,
      },
      after: e,
    });
  });
}

/**
 * The PM authorizes or rejects. Authorizing creates one task per affected page, assigned to the
 * page's designer or developer, so the work and its tracked time are tied to this request.
 */
export async function decideChangeRequest(
  ctx: Ctx,
  crId: string,
  to: Extract<ChangeRequestStatus, "authorized" | "rejected">,
  reason?: string | null,
) {
  const why = text(reason, 2000, "Reason");
  return db.transaction(async (tx) => {
    const { cr, scoped, pageIds } = await lockCr(tx, ctx, crId);
    assertCan(scoped, "change:authorize");
    const problem = crDecisionProblem(cr.status, to, {
      estimateMinutes: cr.estimateMinutes,
      pageCount: pageIds.length,
      reason: why,
    });
    if (problem) throw new ValidationError(CR_PROBLEM_MESSAGE[problem]);
    const now = new Date();
    await tx
      .update(changeRequest)
      .set({
        status: to,
        decidedById: ctx.userId,
        decidedAt: now,
        decisionReason: why,
        updatedAt: now,
      })
      .where(eq(changeRequest.id, cr.id));

    const created: { id: string; pageId: string; assigneeId: string | null }[] = [];
    if (to === "authorized") {
      const task = CR_TASK[cr.type];
      const pages = await tx
        .select({
          id: page.id,
          key: page.key,
          designerId: page.designerId,
          developerId: page.developerId,
        })
        .from(page)
        .where(and(eq(page.organizationId, ctx.organizationId), inArray(page.id, pageIds)));
      for (const p of pages) {
        const assigneeId =
          task.slot === "designer"
            ? p.designerId
            : task.slot === "developer"
              ? p.developerId
              : null;
        const [w] = await tx
          .insert(workItem)
          .values({
            organizationId: ctx.organizationId,
            pageId: p.id,
            type: task.type,
            title: `${cr.key}: ${cr.title}`.slice(0, 300),
            assigneeId,
            changeRequestId: cr.id,
          })
          .returning({ id: workItem.id });
        if (!w) throw new Error("Insert failed");
        created.push({ id: w.id, pageId: p.id, assigneeId });
        await recordAudit(tx, scoped, {
          entity: "work_item",
          entityId: w.id,
          action: "work_item.add",
          projectId: cr.projectId,
          pageId: p.id,
          after: { title: `${cr.key}: ${cr.title}`, type: task.type, assigneeId },
          reason: `Authorized change request ${cr.key}`,
        });
        await notify(tx, ctx, [assigneeId], {
          kind: "work_item.assigned",
          title: `Change ${cr.key} authorized: “${cr.title}” on ${p.key}`,
          href: `/projects/${cr.projectId}?page=${p.id}`,
          startTarget: { kind: "task", workItemId: w.id },
        });
      }
    }
    await recordAudit(tx, scoped, {
      entity: "change_request",
      entityId: cr.id,
      action: `change_request.${to === "authorized" ? "authorize" : "reject"}`,
      projectId: cr.projectId,
      before: { status: cr.status },
      after: { status: to, tasks: created.map((c) => c.id) },
      reason: why,
    });
    await notify(tx, ctx, [cr.requestedById], {
      kind: `change_request.${to}`,
      title: `${cr.key} ${to}: “${cr.title}”`,
      body: why,
      href: `/projects/${cr.projectId}/changes`,
    });
    return { tasks: created.length };
  });
}

/** Close an authorized request. Refused while any of its tasks is still open. */
export async function completeChangeRequest(ctx: Ctx, crId: string) {
  return db.transaction(async (tx) => {
    const { cr, scoped } = await lockCr(tx, ctx, crId);
    assertCan(scoped, "change:authorize");
    const problem = crDecisionProblem(cr.status, "done", {
      estimateMinutes: cr.estimateMinutes,
      pageCount: 1,
    });
    if (problem) throw new ValidationError(CR_PROBLEM_MESSAGE[problem]);
    const open = await tx
      .select({ id: workItem.id })
      .from(workItem)
      .where(
        and(
          eq(workItem.organizationId, ctx.organizationId),
          eq(workItem.changeRequestId, cr.id),
          eq(workItem.done, false),
          eq(workItem.excluded, false),
        ),
      );
    if (open.length > 0)
      throw new ValidationError(
        `${open.length} ${open.length === 1 ? "task is" : "tasks are"} still open for ${cr.key}`,
      );
    const now = new Date();
    await tx
      .update(changeRequest)
      .set({ status: "done", completedAt: now, updatedAt: now })
      .where(eq(changeRequest.id, cr.id));
    await recordAudit(tx, scoped, {
      entity: "change_request",
      entityId: cr.id,
      action: "change_request.done",
      projectId: cr.projectId,
      before: { status: cr.status },
      after: { status: "done" },
    });
  });
}

export type CrPage = { id: string; key: string; name: string; stage: Stage };
export type CrApproval = { pageKey: string; scope: ApprovalScope };

/** Every request in a project with pages, task progress and tracked time. Internal team only. */
export async function listChangeRequests(ctx: Ctx, projectId: string) {
  const scoped = await projectCtx(ctx, projectId);
  if (!isInternal(scoped)) throw new NotFoundError("Project");
  const crs = await db
    .select({
      cr: changeRequest,
      requestedBy: user.name,
    })
    .from(changeRequest)
    .leftJoin(user, eq(user.id, changeRequest.requestedById))
    .where(
      and(
        eq(changeRequest.organizationId, ctx.organizationId),
        eq(changeRequest.projectId, projectId),
      ),
    )
    .orderBy(desc(changeRequest.createdAt));
  const ids = crs.map((r) => r.cr.id);
  const personIds = [
    ...new Set(
      crs.flatMap((r) => [r.cr.decidedById, r.cr.estimatedById]).filter((x): x is string => !!x),
    ),
  ];

  const [links, tasks, sessions, pages, approvals, people] = await Promise.all([
    ids.length
      ? db
          .select({ crId: changeRequestPage.changeRequestId, pageId: changeRequestPage.pageId })
          .from(changeRequestPage)
          .where(
            and(
              eq(changeRequestPage.organizationId, ctx.organizationId),
              inArray(changeRequestPage.changeRequestId, ids),
            ),
          )
      : [],
    ids.length
      ? db
          .select({
            id: workItem.id,
            crId: workItem.changeRequestId,
            done: workItem.done,
            excluded: workItem.excluded,
          })
          .from(workItem)
          .where(
            and(
              eq(workItem.organizationId, ctx.organizationId),
              inArray(workItem.changeRequestId, ids),
            ),
          )
      : [],
    ids.length
      ? db
          .select({
            crId: workItem.changeRequestId,
            startedAt: workItemSession.startedAt,
            endedAt: workItemSession.endedAt,
            verifiedMs: workItemSession.verifiedMs,
          })
          .from(workItemSession)
          .innerJoin(workItem, eq(workItem.id, workItemSession.workItemId))
          .where(
            and(
              eq(workItemSession.organizationId, ctx.organizationId),
              inArray(workItem.changeRequestId, ids),
            ),
          )
      : [],
    db
      .select({ id: page.id, key: page.key, name: page.name, stage: page.stage })
      .from(page)
      .where(and(eq(page.organizationId, ctx.organizationId), eq(page.projectId, projectId)))
      .orderBy(asc(page.key)),
    // Sign-offs currently standing on each page: a change will likely send them back to review.
    db
      .select({ pageId: approval.pageId, scope: approval.scope })
      .from(approval)
      .innerJoin(page, eq(page.id, approval.pageId))
      .where(
        and(
          eq(approval.organizationId, ctx.organizationId),
          eq(page.projectId, projectId),
          eq(approval.decision, "approved"),
          isNull(approval.invalidatedAt),
        ),
      ),
    personIds.length
      ? db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, personIds))
      : [],
  ]);

  const pageById = new Map(pages.map((p) => [p.id, p]));
  const nameById = new Map(people.map((p) => [p.id, p.name]));
  const now = new Date();
  const rows = crs.map(({ cr, requestedBy }) => {
    const crPages = links
      .filter((l) => l.crId === cr.id)
      .map((l) => pageById.get(l.pageId))
      .filter((p): p is CrPage => !!p)
      .sort((a, b) => a.key.localeCompare(b.key));
    const crTasks = tasks.filter((t) => t.crId === cr.id && !t.excluded);
    const crSessions = sessions.filter((s) => s.crId === cr.id);
    const actualMs = crSessions.reduce((n, s) => n + segmentMs(s, now), 0);
    const verifiedMs = crSessions.reduce(
      (n, s) => n + Math.min(s.verifiedMs, segmentMs(s, now)),
      0,
    );
    const pageKeys = new Map(crPages.map((p) => [p.id, p.key]));
    const standing: CrApproval[] = approvals
      .filter((a) => pageKeys.has(a.pageId))
      .map((a) => ({ pageKey: pageKeys.get(a.pageId) ?? "", scope: a.scope }));
    return {
      id: cr.id,
      key: cr.key,
      title: cr.title,
      type: cr.type,
      source: cr.source,
      description: cr.description,
      requestedByName: cr.requestedByName,
      loggedBy: requestedBy,
      createdAt: cr.createdAt,
      status: cr.status,
      estimateMinutes: cr.estimateMinutes,
      scheduleImpactDays: cr.scheduleImpactDays,
      billable: cr.billable,
      impact: cr.impact,
      estimatedBy: cr.estimatedById ? (nameById.get(cr.estimatedById) ?? null) : null,
      estimatedAt: cr.estimatedAt,
      decidedBy: cr.decidedById ? (nameById.get(cr.decidedById) ?? null) : null,
      decidedAt: cr.decidedAt,
      decisionReason: cr.decisionReason,
      completedAt: cr.completedAt,
      pages: crPages,
      tasks: { done: crTasks.filter((t) => t.done).length, total: crTasks.length },
      actualMinutes: Math.round(actualMs / 60_000),
      verifiedMinutes: Math.round(verifiedMs / 60_000),
      standingApprovals: standing,
    };
  });
  const totals: CrTotals = crTotals(rows);
  return {
    rows,
    totals,
    pages,
    can: { write: can(scoped, "change:write"), authorize: can(scoped, "change:authorize") },
  };
}
export type ChangeRequestList = Awaited<ReturnType<typeof listChangeRequests>>;
export type ChangeRequestRow = ChangeRequestList["rows"][number];
