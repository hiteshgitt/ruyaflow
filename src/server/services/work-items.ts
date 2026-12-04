import "server-only";
import { and, eq } from "drizzle-orm";
import { type Ctx, assertCan, can } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { page, workItem } from "@/server/db/schema";
import type { WorkItemType } from "@/server/db/schema/enums";
import { cancelEstimateWarningJob } from "@/server/jobs/boss";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { notify } from "./notifications";
import { clearWarning, closeOpenSessions, sessionAuditView } from "./timers";
import {
  assertCanAssignTask,
  assertProjectDeveloper,
  developerLeads,
  isDevLead,
  lockItem,
} from "./work-item-access";

export {
  addMissedTime,
  adjustWorkItemSession,
  getMyRunningTask,
  listMyWork,
  pauseTimer,
  pauseWorkItem,
  recordHeartbeat,
  resumeWorkItem,
  startTimer,
  startWorkItem,
  stopIdleSessions,
  warnIdleSessions,
  type RunningTask,
  type TimerTarget,
} from "./timers";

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
        startTarget: { kind: "task", workItemId: row.id },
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
    // Someone else's running clock stops when the task moves away from them.
    const stopped = await closeOpenSessions(tx, ctx, { workItemId: w.id }, "reassign", new Date(), {
      exceptUserId: assigneeId,
    });
    if (stopped.length > 0) await clearWarning(tx, w);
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
      after: { assigneeId, stoppedSessions: stopped.map(sessionAuditView) },
    });
    await notify(tx, ctx, [assigneeId], {
      kind: "work_item.assigned",
      title: `You're assigned “${w.title}” on ${pageKey}`,
      body: pageName,
      href: `/projects/${projectId}?page=${w.pageId}`,
      startTarget: { kind: "task", workItemId: w.id },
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
      await closeOpenSessions(tx, ctx, { workItemId: w.id }, "done", now);
      await clearWarning(tx, w);
    } else if (state === "excluded") {
      await closeOpenSessions(tx, ctx, { workItemId: w.id }, "pause", now);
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

function stateOf(w: { done: boolean; excluded: boolean }): WorkItemState {
  return w.excluded ? "excluded" : w.done ? "done" : "open";
}
