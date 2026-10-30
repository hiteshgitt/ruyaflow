import "server-only";
import type { Ctx } from "@/server/auth/permissions";
import type { Tx } from "@/server/db";
import { auditEvent } from "@/server/db/schema";
import type { ActorType } from "@/server/db/schema/enums";

export type AuditInput = {
  entity: string;
  entityId: string;
  action: string;
  projectId?: string | null;
  pageId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  actorType?: ActorType;
};

/** Call inside the same transaction as the change being recorded. */
export async function recordAudit(
  tx: Tx,
  ctx: Pick<Ctx, "organizationId"> & { userId: string | null },
  e: AuditInput,
) {
  await tx.insert(auditEvent).values({
    organizationId: ctx.organizationId,
    actorType: e.actorType ?? "user",
    actorId: ctx.userId,
    entity: e.entity,
    entityId: e.entityId,
    action: e.action,
    projectId: e.projectId ?? null,
    pageId: e.pageId ?? null,
    before: e.before ?? null,
    after: e.after ?? null,
    reason: e.reason ?? null,
  });
}
