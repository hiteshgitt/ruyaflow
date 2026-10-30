import "server-only";
import { and, eq } from "drizzle-orm";
import { CRITERIA, type CriterionCode } from "@/lib/gates";
import { type Ctx, assertCan, ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { gateException, page } from "@/server/db/schema";
import type { Stage } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";

export type ExceptionRequest = {
  gate: Stage;
  scope: CriterionCode[];
  reason: string;
  condition?: string | null;
  expiresAt?: Date | null;
};

export async function requestException(ctx: Ctx, pageId: string, input: ExceptionRequest) {
  if (input.scope.length === 0)
    throw new ValidationError("Exception must name at least one criterion");
  if (input.scope.some((c) => !(c in CRITERIA)))
    throw new ValidationError("Unknown gate criterion");
  if (!input.reason.trim()) throw new ValidationError("A reason is required");
  if (!input.condition?.trim() && !input.expiresAt)
    throw new ValidationError("Set an expiry or a condition");

  return db.transaction(async (tx) => {
    const p = await tx.query.page.findFirst({
      columns: { id: true, projectId: true },
      where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
    });
    if (!p) throw new NotFoundError("Page");
    const scoped = await projectCtx(ctx, p.projectId);
    assertCan(scoped, "exception:request");

    const [row] = await tx
      .insert(gateException)
      .values({
        organizationId: ctx.organizationId,
        pageId,
        gate: input.gate,
        scope: input.scope,
        reason: input.reason.trim(),
        condition: input.condition?.trim() || null,
        expiresAt: input.expiresAt ?? null,
        requestedById: ctx.userId,
      })
      .returning();
    if (!row) throw new Error("Insert failed");
    await recordAudit(tx, scoped, {
      entity: "gate_exception",
      entityId: row.id,
      action: "exception.request",
      projectId: p.projectId,
      pageId,
      after: {
        gate: row.gate,
        scope: row.scope,
        expiresAt: row.expiresAt,
        condition: row.condition,
      },
      reason: row.reason,
    });
    return row;
  });
}

/** PM / org admin only, and never the person who requested it. */
export async function decideException(
  ctx: Ctx,
  exceptionId: string,
  decision: "approved" | "rejected",
  reason?: string,
) {
  return db.transaction(async (tx) => {
    const [ex] = await tx
      .select()
      .from(gateException)
      .where(
        and(
          eq(gateException.id, exceptionId),
          eq(gateException.organizationId, ctx.organizationId),
        ),
      )
      .for("update");
    if (!ex) throw new NotFoundError("Exception");
    const p = await tx.query.page.findFirst({
      columns: { projectId: true },
      where: and(eq(page.id, ex.pageId), eq(page.organizationId, ctx.organizationId)),
    });
    if (!p) throw new NotFoundError("Page");
    const scoped = await projectCtx(ctx, p.projectId);
    assertCan(scoped, "exception:approve");
    if (ex.requestedById === ctx.userId)
      throw new ForbiddenError("exception:approve", "Requester cannot decide their own exception");
    if (ex.status !== "requested") throw new ValidationError(`Exception is already ${ex.status}`);
    if (ex.expiresAt && ex.expiresAt <= new Date())
      throw new ValidationError("Exception has already expired");

    const [row] = await tx
      .update(gateException)
      .set({ status: decision, approvedById: ctx.userId, decidedAt: new Date() })
      .where(eq(gateException.id, ex.id))
      .returning();
    await recordAudit(tx, scoped, {
      entity: "gate_exception",
      entityId: ex.id,
      action: `exception.${decision === "approved" ? "approve" : "reject"}`,
      projectId: p.projectId,
      pageId: ex.pageId,
      before: { status: ex.status },
      after: { status: decision },
      reason: reason?.trim() || null,
    });
    return row;
  });
}
