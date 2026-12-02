import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { activeMs, estimateWarnDelayMs } from "@/lib/time";
import { type Ctx, assertCan, can, ForbiddenError } from "@/server/auth/permissions";
import { type Tx, db } from "@/server/db";
import { page, projectMember, workItem, workItemSession } from "@/server/db/schema";
import type { SessionEndReason, WorkItemType } from "@/server/db/schema/enums";
import { cancelEstimateWarningJob, scheduleEstimateWarning } from "@/server/jobs/boss";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { notify } from "./notifications";

/**
 * Developer task list for a page. Implementation progress is done/total of these tasks —
 * never a typed-in or AI-estimated percentage. Excluded tasks leave the denominator but stay
 * listed, and excluding one needs a reason.
 *
 * Active time comes from work_item_session segments (Start / Pause / Resume). An estimate is
 * required before Start; overtime still counts after the estimate is exhausted.
 */
export type WorkItemState = "open" | "done" | "excluded";

export async function addWorkItem(
  ctx: Ctx,
  pageId: string,
  input: { title: string; type: WorkItemType; assigneeId?: string | null },
) {
  const title = input.title.trim();
  if (!title) throw new ValidationError("Describe the task");
  return db.transaction(async (tx) => {
    const p = await tx.query.page.findFirst({
      columns: { id: true, projectId: true, key: true, name: true },
      where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
    });
    if (!p) throw new NotFoundError("Page");
    const scoped = await projectCtx(ctx, p.projectId);
    assertCan(scoped, "checklist:implementation");

    let assigneeId = input.assigneeId ?? null;
    if (assigneeId !== undefined && assigneeId !== null) {
      await assertCanAssignTask(ctx, scoped, p.projectId);
      await assertProjectDeveloper(ctx, p.projectId, assigneeId);
    } else if (can(scoped, "team:assign") || (await isDevLead(ctx, p.projectId))) {
      // TL/PM adding a task without assignee leaves it open for claim.
      assigneeId = null;
    } else {
      // Developers adding their own task default to themselves.
      assigneeId = ctx.userId;
    }

    const [row] = await tx
      .insert(workItem)
      .values({
        organizationId: ctx.organizationId,
        pageId,
        type: input.type,
        title,
        assigneeId,
      })
      .returning();
    if (!row) throw new Error("Insert failed");
    await recordAudit(tx, scoped, {
      entity: "work_item",
      entityId: row.id,
      action: "work_item.add",
      projectId: p.projectId,
      pageId,
      after: { title: row.title, type: row.type, assigneeId },
    });
    if (assigneeId && assigneeId !== ctx.userId) {
      await notify(tx, ctx, [assigneeId], {
        kind: "work_item.assigned",
        title: `You're assigned “${row.title}” on ${p.key}`,
        href: `/projects/${p.projectId}?page=${p.id}`,
      });
    }
    return row;
  });
}

export async function assignWorkItem(ctx: Ctx, itemId: string, assigneeId: string | null) {
  return db.transaction(async (tx) => {
    const { w, projectId, scoped, pageKey, pageName } = await lockItem(tx, ctx, itemId, {
      needAssign: true,
    });
    if (assigneeId) await assertProjectDeveloper(ctx, projectId, assigneeId);
    if (w.assigneeId === assigneeId) return w;
    const [row] = await tx
      .update(workItem)
      .set({ assigneeId, updatedAt: new Date() })
      .where(eq(workItem.id, w.id))
      .returning();
    if (!row) throw new Error("Update failed");
    await recordAudit(tx, scoped, {
      entity: "work_item",
      entityId: w.id,
      action: "work_item.assign",
      projectId,
      pageId: w.pageId,
      before: { assigneeId: w.assigneeId },
      after: { assigneeId },
    });
    await notify(tx, ctx, [assigneeId], {
      kind: "work_item.assigned",
      title: `You're assigned “${w.title}” on ${pageKey}`,
      body: pageName,
      href: `/projects/${projectId}?page=${w.pageId}`,
    });
    return row;
  });
}

/** Developer sets the estimate (minutes). Required before Start; notifies the dev lead. */
export async function setWorkItemEstimate(ctx: Ctx, itemId: string, estimateMinutes: number) {
  if (!Number.isInteger(estimateMinutes) || estimateMinutes < 1 || estimateMinutes > 60 * 24 * 14) {
    throw new ValidationError("Estimate must be between 1 minute and 14 days");
  }
  return db.transaction(async (tx) => {
    const { w, projectId, scoped, pageKey } = await lockItem(tx, ctx, itemId);
    if (w.excluded) throw new ValidationError("This task is out of scope");
    if (w.done) throw new ValidationError("This task is already done");
    const now = new Date();
    // Changing the estimate clears the prior 10-min warning so a new one can fire.
    if (w.estimateWarningJobId) await cancelEstimateWarningJob(w.estimateWarningJobId);
    const [row] = await tx
      .update(workItem)
      .set({
        estimateMinutes,
        estimateSetAt: now,
        estimateSetById: ctx.userId,
        estimateWarningSentAt: null,
        estimateWarningJobId: null,
        updatedAt: now,
      })
      .where(eq(workItem.id, w.id))
      .returning();
    if (!row) throw new Error("Update failed");
    await recordAudit(tx, scoped, {
      entity: "work_item",
      entityId: w.id,
      action: "work_item.estimate",
      projectId,
      pageId: w.pageId,
      before: { estimateMinutes: w.estimateMinutes },
      after: { estimateMinutes },
    });
    const leads = await developerLeads(tx, ctx.organizationId, projectId);
    await notify(tx, ctx, leads, {
      kind: "work_item.estimate",
      title: `Estimate set for “${w.title}” on ${pageKey}`,
      body: `${estimateMinutes} min`,
      href: `/projects/${projectId}?page=${w.pageId}`,
    });
    return row;
  });
}

export async function setWorkItemState(
  ctx: Ctx,
  itemId: string,
  state: WorkItemState,
  reason?: string,
) {
  const why = reason?.trim() || null;
  if (state === "excluded" && !why) throw new ValidationError("Say why this task is out of scope");
  return db.transaction(async (tx) => {
    const { w, projectId, scoped } = await lockItem(tx, ctx, itemId);
    const now = new Date();
    if (state === "done") {
      await closeOpenSessions(tx, ctx, w.id, "done", now);
      await clearWarning(tx, w);
    } else if (state === "excluded") {
      await closeOpenSessions(tx, ctx, w.id, "pause", now);
      await clearWarning(tx, w);
    }
    const [row] = await tx
      .update(workItem)
      .set({
        done: state === "done",
        excluded: state === "excluded",
        completedAt: state === "done" ? (w.done ? w.completedAt : now) : null,
        updatedAt: now,
      })
      .where(eq(workItem.id, w.id))
      .returning();
    if (!row) throw new Error("Update failed");
    await recordAudit(tx, scoped, {
      entity: "work_item",
      entityId: w.id,
      action: "work_item.update",
      projectId,
      pageId: w.pageId,
      before: { title: w.title, state: stateOf(w) },
      after: { title: row.title, state },
      reason: why,
    });
    return row;
  });
}

/**
 * Start or resume active work on a task. Requires an estimate. Auto-pauses any other running
 * task for this user. Schedules the estimate-minus-10m warning from remaining active time.
 */
export async function startWorkItem(ctx: Ctx, itemId: string) {
  const result = await db.transaction(async (tx) => {
    const { w, projectId, scoped, pageKey } = await lockItem(tx, ctx, itemId);
    if (w.excluded) throw new ValidationError("This task is out of scope");
    if (w.done) throw new ValidationError("This task is already done");
    if (!w.estimateMinutes || !w.estimateSetAt) {
      throw new ValidationError("Add an estimate before starting this task");
    }

    const now = new Date();
    const existing = await tx.query.workItemSession.findFirst({
      where: and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.workItemId, w.id),
        isNull(workItemSession.endedAt),
      ),
    });
    if (existing) {
      if (existing.userId === ctx.userId) throw new ValidationError("This task is already running");
      throw new ValidationError("Someone else is already running this task");
    }

    // Pause any other open session for this user (context switch).
    const switched = await pauseOtherSessions(tx, ctx, w.id, now);

    const [session] = await tx
      .insert(workItemSession)
      .values({
        organizationId: ctx.organizationId,
        workItemId: w.id,
        userId: ctx.userId,
        startedAt: now,
      })
      .returning();
    if (!session) throw new Error("Session insert failed");

    const firstStart = !w.startedAt;
    const [row] = await tx
      .update(workItem)
      .set({
        startedAt: w.startedAt ?? now,
        startedById: w.startedById ?? ctx.userId,
        assigneeId: w.assigneeId ?? ctx.userId,
        updatedAt: now,
      })
      .where(eq(workItem.id, w.id))
      .returning();
    if (!row) throw new Error("Update failed");

    await recordAudit(tx, scoped, {
      entity: "work_item",
      entityId: w.id,
      action: firstStart ? "work_item.start" : "work_item.resume",
      projectId,
      pageId: w.pageId,
      after: {
        title: w.title,
        startedAt: now.toISOString(),
        switchedFrom: switched.map((s) => s.workItemId),
      },
    });

    const sessions = await tx
      .select({
        startedAt: workItemSession.startedAt,
        endedAt: workItemSession.endedAt,
      })
      .from(workItemSession)
      .where(
        and(
          eq(workItemSession.organizationId, ctx.organizationId),
          eq(workItemSession.workItemId, w.id),
        ),
      );
    const ms = activeMs(sessions, now);
    const delay = estimateWarnDelayMs(w.estimateMinutes, ms);
    let jobId: string | null = null;
    if (delay !== null && !w.estimateWarningSentAt) {
      jobId = await scheduleEstimateWarning(
        {
          organizationId: ctx.organizationId,
          workItemId: w.id,
          userId: ctx.userId,
          estimateSetAt: w.estimateSetAt.toISOString(),
        },
        delay,
        w.estimateWarningJobId,
      );
      if (jobId) {
        await tx
          .update(workItem)
          .set({ estimateWarningJobId: jobId, updatedAt: now })
          .where(eq(workItem.id, w.id));
      }
    }

    return { row, pageKey, projectId, switched };
  });
  return result.row;
}

export async function pauseWorkItem(ctx: Ctx, itemId: string) {
  return db.transaction(async (tx) => {
    const { w, projectId, scoped } = await lockItem(tx, ctx, itemId);
    const now = new Date();
    const open = await tx.query.workItemSession.findFirst({
      where: and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.workItemId, w.id),
        eq(workItemSession.userId, ctx.userId),
        isNull(workItemSession.endedAt),
      ),
    });
    if (!open) throw new ValidationError("This task is not running");
    await tx
      .update(workItemSession)
      .set({ endedAt: now, endReason: "pause", updatedAt: now })
      .where(eq(workItemSession.id, open.id));
    await clearWarning(tx, w);
    await recordAudit(tx, scoped, {
      entity: "work_item",
      entityId: w.id,
      action: "work_item.pause",
      projectId,
      pageId: w.pageId,
      after: { title: w.title, pausedAt: now.toISOString() },
    });
    return w;
  });
}

/** Alias for start — resume is the same gate (estimate + one open session). */
export async function resumeWorkItem(ctx: Ctx, itemId: string) {
  return startWorkItem(ctx, itemId);
}

export async function removeWorkItem(ctx: Ctx, itemId: string) {
  return db.transaction(async (tx) => {
    const { w, projectId, scoped } = await lockItem(tx, ctx, itemId);
    await clearWarning(tx, w);
    await tx.delete(workItem).where(eq(workItem.id, w.id));
    await recordAudit(tx, scoped, {
      entity: "work_item",
      entityId: w.id,
      action: "work_item.remove",
      projectId,
      pageId: w.pageId,
      before: { title: w.title, type: w.type, state: stateOf(w) },
    });
  });
}

/** The caller's currently running task, for the sticky header chip. */
export async function getMyRunningTask(ctx: Ctx) {
  const open = await db
    .select({
      sessionId: workItemSession.id,
      startedAt: workItemSession.startedAt,
      workItemId: workItem.id,
      title: workItem.title,
      estimateMinutes: workItem.estimateMinutes,
      pageId: page.id,
      pageKey: page.key,
      pageName: page.name,
      projectId: page.projectId,
    })
    .from(workItemSession)
    .innerJoin(
      workItem,
      and(
        eq(workItem.id, workItemSession.workItemId),
        eq(workItem.organizationId, ctx.organizationId),
      ),
    )
    .innerJoin(page, and(eq(page.id, workItem.pageId), eq(page.organizationId, ctx.organizationId)))
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.userId, ctx.userId),
        isNull(workItemSession.endedAt),
      ),
    )
    .limit(1);
  const row = open[0];
  if (!row) return null;

  const sessions = await db
    .select({
      startedAt: workItemSession.startedAt,
      endedAt: workItemSession.endedAt,
    })
    .from(workItemSession)
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.workItemId, row.workItemId),
      ),
    );
  const now = new Date();
  return {
    workItemId: row.workItemId,
    title: row.title,
    estimateMinutes: row.estimateMinutes,
    pageId: row.pageId,
    pageKey: row.pageKey,
    pageName: row.pageName,
    projectId: row.projectId,
    runningSince: row.startedAt,
    activeMs: activeMs(sessions, now),
  };
}

function stateOf(w: { done: boolean; excluded: boolean }): WorkItemState {
  return w.excluded ? "excluded" : w.done ? "done" : "open";
}

async function lockItem(tx: Tx, ctx: Ctx, itemId: string, opts?: { needAssign?: boolean }) {
  const [item] = await tx
    .select({
      w: workItem,
      projectId: page.projectId,
      pageKey: page.key,
      pageName: page.name,
    })
    .from(workItem)
    .innerJoin(page, and(eq(page.id, workItem.pageId), eq(page.organizationId, ctx.organizationId)))
    .where(and(eq(workItem.id, itemId), eq(workItem.organizationId, ctx.organizationId)))
    .for("update", { of: workItem });
  if (!item) throw new NotFoundError("Task");
  const scoped = await projectCtx(ctx, item.projectId);
  if (opts?.needAssign) await assertCanAssignTask(ctx, scoped, item.projectId);
  else assertCan(scoped, "checklist:implementation");
  return { ...item, scoped };
}

async function assertCanAssignTask(ctx: Ctx, scoped: Ctx, projectId: string) {
  if (can(scoped, "team:assign")) return;
  if (await isDevLead(ctx, projectId)) return;
  throw new ForbiddenError("team:assign", "Only a PM, BA or the dev lead can assign tasks");
}

async function isDevLead(ctx: Ctx, projectId: string) {
  const m = await db.query.projectMember.findFirst({
    columns: { id: true },
    where: and(
      eq(projectMember.organizationId, ctx.organizationId),
      eq(projectMember.projectId, projectId),
      eq(projectMember.userId, ctx.userId),
      eq(projectMember.role, "developer"),
      eq(projectMember.isLead, true),
    ),
  });
  return !!m;
}

async function assertProjectDeveloper(ctx: Ctx, projectId: string, userId: string) {
  const m = await db.query.projectMember.findFirst({
    columns: { role: true },
    where: and(
      eq(projectMember.organizationId, ctx.organizationId),
      eq(projectMember.projectId, projectId),
      eq(projectMember.userId, userId),
    ),
  });
  if (!m) throw new ValidationError("Add this person to the project first");
  if (m.role !== "developer") {
    throw new ValidationError("Only developers on this project can take development tasks");
  }
}

async function developerLeads(tx: Tx, organizationId: string, projectId: string) {
  const rows = await tx
    .select({ userId: projectMember.userId })
    .from(projectMember)
    .where(
      and(
        eq(projectMember.organizationId, organizationId),
        eq(projectMember.projectId, projectId),
        eq(projectMember.role, "developer"),
        eq(projectMember.isLead, true),
      ),
    );
  return rows.map((r) => r.userId);
}

async function pauseOtherSessions(tx: Tx, ctx: Ctx, keepWorkItemId: string, now: Date) {
  const open = await tx
    .select()
    .from(workItemSession)
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.userId, ctx.userId),
        isNull(workItemSession.endedAt),
      ),
    );
  const others = open.filter((s) => s.workItemId !== keepWorkItemId);
  if (others.length === 0) return [];
  await tx
    .update(workItemSession)
    .set({ endedAt: now, endReason: "switch" satisfies SessionEndReason, updatedAt: now })
    .where(
      inArray(
        workItemSession.id,
        others.map((s) => s.id),
      ),
    );
  for (const s of others) {
    const w = await tx.query.workItem.findFirst({
      where: and(eq(workItem.id, s.workItemId), eq(workItem.organizationId, ctx.organizationId)),
    });
    if (w) await clearWarning(tx, w);
  }
  return others;
}

async function closeOpenSessions(
  tx: Tx,
  ctx: Ctx,
  workItemId: string,
  reason: SessionEndReason,
  now: Date,
) {
  await tx
    .update(workItemSession)
    .set({ endedAt: now, endReason: reason, updatedAt: now })
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.workItemId, workItemId),
        isNull(workItemSession.endedAt),
      ),
    );
}

async function clearWarning(
  tx: Tx,
  w: { id: string; estimateWarningJobId: string | null; organizationId?: string },
) {
  if (w.estimateWarningJobId) await cancelEstimateWarningJob(w.estimateWarningJobId);
  await tx
    .update(workItem)
    .set({ estimateWarningJobId: null, updatedAt: new Date() })
    .where(eq(workItem.id, w.id));
}
