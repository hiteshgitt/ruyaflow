import "server-only";
import { and, eq } from "drizzle-orm";
import { type Ctx, ForbiddenError, assertCan, can } from "@/server/auth/permissions";
import { type Tx, db } from "@/server/db";
import { page, projectMember, workItem } from "@/server/db/schema";
import type { Role } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { NotFoundError, ValidationError } from "./errors";

/** Shared task access checks for work-items.ts and timers.ts. */

export async function lockItem(tx: Tx, ctx: Ctx, itemId: string, opts?: { needAssign?: boolean }) {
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

export async function assertCanAssignTask(ctx: Ctx, scoped: Ctx, projectId: string) {
  if (can(scoped, "team:assign")) return;
  if (await isDevLead(ctx, projectId)) return;
  throw new ForbiddenError("team:assign", "Only a PM, BA or the dev lead can assign tasks");
}

export async function isDevLead(ctx: Ctx, projectId: string) {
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

export async function assertProjectDeveloper(ctx: Ctx, projectId: string, userId: string) {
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

export async function developerLeads(tx: Tx, organizationId: string, projectId: string) {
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

/** Leads of one discipline on a project (designer / developer / qa / seo). */
export async function disciplineLeads(
  tx: Tx,
  organizationId: string,
  projectId: string,
  role: Role,
) {
  const rows = await tx
    .select({ userId: projectMember.userId })
    .from(projectMember)
    .where(
      and(
        eq(projectMember.organizationId, organizationId),
        eq(projectMember.projectId, projectId),
        eq(projectMember.role, role),
        eq(projectMember.isLead, true),
      ),
    );
  return rows.map((r) => r.userId);
}
