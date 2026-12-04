import "server-only";
import { and, eq } from "drizzle-orm";
import { type Ctx, can } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { project, projectMember } from "@/server/db/schema";
import { ROLES, type Role } from "@/server/db/schema/enums";
import { NotFoundError } from "./errors";

/**
 * Resolves the caller's effective role inside a project. Admins and PMs see every project in
 * their org; everyone else needs a project membership, whose role overrides the org role.
 * Missing or foreign projects are reported as not found (no existence leaks across tenants).
 */
export async function projectCtx(ctx: Ctx, projectId: string): Promise<Ctx> {
  const p = await db.query.project.findFirst({
    columns: { id: true },
    where: and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Project");
  if (ctx.role === "org_admin" || ctx.role === "project_manager") return ctx;

  const m = await db.query.projectMember.findFirst({
    columns: { role: true },
    where: and(
      eq(projectMember.organizationId, ctx.organizationId),
      eq(projectMember.projectId, projectId),
      eq(projectMember.userId, ctx.userId),
    ),
  });
  if (!m) throw new NotFoundError("Project");
  const role = (ROLES as readonly string[]).includes(m.role) ? (m.role as Role) : "viewer";
  const scoped = { ...ctx, role };
  if (!can(scoped, "project:read")) throw new NotFoundError("Project");
  return scoped;
}

/**
 * The person's own discipline on a project (their project_member role), whatever their org
 * role. A PM who is also this project's developer gets "developer". Null when not a member.
 */
export async function myProjectRole(ctx: Ctx, projectId: string): Promise<Role | null> {
  const m = await db.query.projectMember.findFirst({
    columns: { role: true },
    where: and(
      eq(projectMember.organizationId, ctx.organizationId),
      eq(projectMember.projectId, projectId),
      eq(projectMember.userId, ctx.userId),
    ),
  });
  return m && (ROLES as readonly string[]).includes(m.role) ? (m.role as Role) : null;
}
