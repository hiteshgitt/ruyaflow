import "server-only";
import { and, eq } from "drizzle-orm";
import { type Ctx, assertCan } from "@/server/auth/permissions";
import { type Tx, db } from "@/server/db";
import { page, workItem } from "@/server/db/schema";
import type { WorkItemType } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";

/**
 * Developer task list for a page. Implementation progress is done/total of these tasks —
 * never a typed-in or AI-estimated percentage. Excluded tasks leave the denominator but stay
 * listed, and excluding one needs a reason.
 */
export type WorkItemState = "open" | "done" | "excluded";

export async function addWorkItem(
  ctx: Ctx,
  pageId: string,
  input: { title: string; type: WorkItemType },
) {
  const title = input.title.trim();
  if (!title) throw new ValidationError("Describe the task");
  return db.transaction(async (tx) => {
    const p = await tx.query.page.findFirst({
      columns: { id: true, projectId: true },
      where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
    });
    if (!p) throw new NotFoundError("Page");
    const scoped = await projectCtx(ctx, p.projectId);
    assertCan(scoped, "checklist:implementation");
    const [row] = await tx
      .insert(workItem)
      .values({ organizationId: ctx.organizationId, pageId, type: input.type, title })
      .returning();
    if (!row) throw new Error("Insert failed");
    await recordAudit(tx, scoped, {
      entity: "work_item",
      entityId: row.id,
      action: "work_item.add",
      projectId: p.projectId,
      pageId,
      after: { title: row.title, type: row.type },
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
    const [row] = await tx
      .update(workItem)
      .set({
        done: state === "done",
        excluded: state === "excluded",
        // Finish time is when it was ticked; re-ticking a done task keeps the original.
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
 * Records when someone began a task. Paired with the finish time set on ticking it done, this
 * gives task duration from what actually happened — there is no running timer or typed hours.
 */
export async function startWorkItem(ctx: Ctx, itemId: string) {
  return db.transaction(async (tx) => {
    const { w, projectId, scoped } = await lockItem(tx, ctx, itemId);
    if (w.excluded) throw new ValidationError("This task is out of scope");
    if (w.done) throw new ValidationError("This task is already done");
    if (w.startedAt) throw new ValidationError("This task was already started");
    const now = new Date();
    const [row] = await tx
      .update(workItem)
      .set({ startedAt: now, startedById: ctx.userId, updatedAt: now })
      .where(eq(workItem.id, w.id))
      .returning();
    if (!row) throw new Error("Update failed");
    await recordAudit(tx, scoped, {
      entity: "work_item",
      entityId: w.id,
      action: "work_item.start",
      projectId,
      pageId: w.pageId,
      after: { title: w.title, startedAt: now.toISOString() },
    });
    return row;
  });
}

export async function removeWorkItem(ctx: Ctx, itemId: string) {
  return db.transaction(async (tx) => {
    const { w, projectId, scoped } = await lockItem(tx, ctx, itemId);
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

async function lockItem(tx: Tx, ctx: Ctx, itemId: string) {
  const [item] = await tx
    .select({ w: workItem, projectId: page.projectId })
    .from(workItem)
    .innerJoin(page, and(eq(page.id, workItem.pageId), eq(page.organizationId, ctx.organizationId)))
    .where(and(eq(workItem.id, itemId), eq(workItem.organizationId, ctx.organizationId)))
    .for("update", { of: workItem });
  if (!item) throw new NotFoundError("Task");
  const scoped = await projectCtx(ctx, item.projectId);
  assertCan(scoped, "checklist:implementation");
  return { ...item, scoped };
}
