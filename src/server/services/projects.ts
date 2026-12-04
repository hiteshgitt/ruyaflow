import "server-only";
import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { type Ctx, ForbiddenError, assertCan, can } from "@/server/auth/permissions";
import { db, type Tx } from "@/server/db";
import { checklistItem, member, page, project, projectMember, user } from "@/server/db/schema";
import {
  PROJECT_CATEGORIES,
  type PagePriority,
  type ProjectCategory,
  ROLES,
  type Role,
} from "@/server/db/schema/enums";
import { findDuplicatePages as findDuplicates } from "@/lib/sitemap";
import { PAGE_ROLE_SLOTS, isPageRoleSlot } from "@/lib/team";
import { projectCtx } from "./access";
import { assignableSlots } from "./assignments";
import { recordAudit } from "./audit";
import { defaultChecklistRows } from "./checklists";
import { NotFoundError, ValidationError } from "./errors";

export type NewProject = {
  name: string;
  category: ProjectCategory;
  clientName?: string | null;
  startDate?: string | null;
  targetLaunchDate?: string | null;
};

export async function createProject(ctx: Ctx, input: NewProject) {
  assertCan(ctx, "project:manage");
  if (!input.name.trim()) throw new ValidationError("Name the project");
  if (!(PROJECT_CATEGORIES as readonly string[]).includes(input.category))
    throw new ValidationError("Pick a project category");
  if (input.startDate && input.targetLaunchDate && input.targetLaunchDate < input.startDate)
    throw new ValidationError("Launch date is before the start date");

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(project)
      .values({
        organizationId: ctx.organizationId,
        name: input.name.trim(),
        category: input.category,
        clientName: input.clientName?.trim() || null,
        startDate: input.startDate || null,
        targetLaunchDate: input.targetLaunchDate || null,
        ownerId: ctx.userId,
      })
      .returning();
    if (!row) throw new Error("Insert failed");
    await recordAudit(tx, ctx, {
      entity: "project",
      entityId: row.id,
      action: "project.create",
      projectId: row.id,
      after: {
        name: row.name,
        category: row.category,
        clientName: row.clientName,
        targetLaunchDate: row.targetLaunchDate,
      },
    });
    return row;
  });
}

/** Re-tag a project for the projects-home tabs. Same gates; category is for sorting only. */
export async function setProjectCategory(ctx: Ctx, projectId: string, category: ProjectCategory) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "project:manage");
  if (!(PROJECT_CATEGORIES as readonly string[]).includes(category))
    throw new ValidationError("Pick a project category");

  return db.transaction(async (tx) => {
    const existing = await tx.query.project.findFirst({
      where: and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)),
    });
    if (!existing) throw new NotFoundError("Project");
    if (existing.category === category) return existing;
    const [row] = await tx
      .update(project)
      .set({ category, updatedAt: new Date() })
      .where(and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)))
      .returning();
    if (!row) throw new NotFoundError("Project");
    await recordAudit(tx, ctx, {
      entity: "project",
      entityId: row.id,
      action: "project.category_set",
      projectId: row.id,
      before: { category: existing.category },
      after: { category },
    });
    return row;
  });
}

export type NewPage = {
  name: string;
  path?: string | null;
  section?: string | null;
  template?: string | null;
  priority?: PagePriority;
};

async function projectPages(tx: Pick<Tx, "select">, ctx: Ctx, projectId: string) {
  return tx
    .select({ key: page.key, name: page.name, path: page.path })
    .from(page)
    .where(and(eq(page.organizationId, ctx.organizationId), eq(page.projectId, projectId)));
}

/** Pages in the list that already exist in the project (by name or path) or repeat within the list. */
export async function findDuplicatePages(ctx: Ctx, projectId: string, pages: NewPage[]) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "page:add");
  return findDuplicates(await projectPages(db, ctx, projectId), pages);
}

/**
 * Adds pages (one or a pasted sitemap) with sequential human keys, e.g. PG-013. Duplicates of
 * existing pages are refused unless the caller has confirmed them with `allowDuplicates`.
 */
export async function addPages(
  ctx: Ctx,
  projectId: string,
  pages: NewPage[],
  opts: { allowDuplicates?: boolean } = {},
) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "page:add");
  const clean = pages.map((p) => ({ ...p, name: p.name.trim() })).filter((p) => p.name);
  if (clean.length === 0) throw new ValidationError("Add at least one page");
  if (clean.length > 500) throw new ValidationError("Add at most 500 pages at a time");

  return db.transaction(async (tx) => {
    if (!opts.allowDuplicates) {
      const dups = findDuplicates(await projectPages(tx, ctx, projectId), clean);
      if (dups.length > 0) {
        const names = dups.map((d) => d.name).join(", ");
        throw new ValidationError(`Already in this project or listed twice: ${names}`);
      }
    }
    // Reserve a block of numbers atomically so concurrent adds never reuse a key.
    const [counter] = await tx
      .update(project)
      .set({
        nextPageNumber: sql`${project.nextPageNumber} + ${clean.length}`,
        updatedAt: new Date(),
      })
      .where(and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)))
      .returning({
        next: project.nextPageNumber,
        prefix: project.pageKeyPrefix,
        seoOwner: project.seoOwner,
      });
    if (!counter) throw new NotFoundError("Project");
    const first = counter.next - clean.length;

    const rows = await tx
      .insert(page)
      .values(
        clean.map((p, i) => ({
          organizationId: ctx.organizationId,
          projectId,
          key: `${counter.prefix}-${String(first + i).padStart(3, "0")}`,
          name: p.name,
          path: p.path?.trim() || null,
          section: p.section?.trim() || null,
          template: p.template?.trim() || null,
          priority: p.priority ?? "medium",
        })),
      )
      .returning({ id: page.id, key: page.key, name: page.name });
    // Every page starts with the QA sign-off checklist, plus SEO details when SEO is in scope.
    const defaults = rows.flatMap((r) =>
      defaultChecklistRows(ctx.organizationId, r.id, counter.seoOwner !== "not_in_scope"),
    );
    if (defaults.length > 0) await tx.insert(checklistItem).values(defaults);
    for (const r of rows) {
      await recordAudit(tx, scoped, {
        entity: "page",
        entityId: r.id,
        action: "page.create",
        projectId,
        pageId: r.id,
        after: { key: r.key, name: r.name },
      });
    }
    return rows;
  });
}

/** Members with project access, plus (for people who can staff) org members who could be added. */
export async function listProjectMembers(ctx: Ctx, projectId: string) {
  const scoped = await projectCtx(ctx, projectId);
  const manage = can(scoped, "project:manage");
  const assignTeam = can(scoped, "team:assign");
  const [staffRoles, members, orgMembers] = await Promise.all([
    staffableRoles(ctx, scoped, projectId),
    db
      .select({
        id: projectMember.id,
        userId: projectMember.userId,
        role: projectMember.role,
        isLead: projectMember.isLead,
        name: user.name,
        email: user.email,
        image: user.image,
      })
      .from(projectMember)
      .innerJoin(user, eq(user.id, projectMember.userId))
      .where(
        and(
          eq(projectMember.organizationId, ctx.organizationId),
          eq(projectMember.projectId, projectId),
        ),
      )
      .orderBy(asc(user.name)),
    db
      .select({
        userId: member.userId,
        role: member.role,
        name: user.name,
        email: user.email,
        image: user.image,
      })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(eq(member.organizationId, ctx.organizationId))
      .orderBy(asc(user.name)),
  ]);
  const inProject = new Set(members.map((m) => m.userId));
  // Admins and PMs reach every project, so they're assignable without a membership row.
  const orgWide = orgMembers.filter(
    (m) => !inProject.has(m.userId) && (m.role === "org_admin" || m.role === "project_manager"),
  );
  // A lead (not a PM or BA) only sees people of their own discipline to add.
  const leadOnly = !assignTeam && staffRoles.length > 0;
  return {
    members,
    orgWide,
    candidates: orgMembers.filter(
      (m) =>
        staffRoles.length > 0 &&
        !inProject.has(m.userId) &&
        // Org admins and PMs see every project anyway, but can also take a discipline here
        // (e.g. a PM who also develops this site) — only people who staff the project add them.
        (!orgWide.includes(m) || !leadOnly) &&
        (!leadOnly || staffRoles.includes(m.role as Role)),
    ),
    can: { manage, assignTeam, staffRoles, documents: can(scoped, "document:write") },
  };
}

export type ProjectMembers = Awaited<ReturnType<typeof listProjectMembers>>;

/**
 * Project roles the caller may add, move or remove: PMs and admins any; a BA (team:assign) the
 * designer, developer, QA and SEO roles; a project lead only their own discipline.
 */
async function staffableRoles(ctx: Ctx, scoped: Ctx, projectId: string): Promise<Role[]> {
  if (can(scoped, "project:manage")) return ROLES.filter((r) => r !== "org_admin");
  if (can(scoped, "team:assign")) return [...PAGE_ROLE_SLOTS];
  return assignableSlots(ctx, scoped, projectId);
}

async function assertCanStaff(ctx: Ctx, scoped: Ctx, projectId: string, ...roles: Role[]) {
  const allowed = await staffableRoles(ctx, scoped, projectId);
  if (roles.every((r) => allowed.includes(r))) return;
  if (allowed.length === 0) assertCan(scoped, "team:assign");
  if (allowed.every(isPageRoleSlot) && allowed.length < PAGE_ROLE_SLOTS.length)
    throw new ForbiddenError(
      "team:assign",
      "Leads can only add or remove people of their own discipline",
    );
  throw new ForbiddenError(
    "project:manage",
    "Only a PM can add or change PM, BA, client and viewer access",
  );
}

export async function addProjectMember(ctx: Ctx, projectId: string, userId: string, role: Role) {
  const scoped = await projectCtx(ctx, projectId);
  if (role === "org_admin") throw new ValidationError("Org admin is an organization role");
  await assertCanStaff(ctx, scoped, projectId, role);

  return db.transaction(async (tx) => {
    const m = await tx.query.member.findFirst({
      columns: { id: true, role: true, isLead: true },
      where: and(eq(member.organizationId, ctx.organizationId), eq(member.userId, userId)),
    });
    if (!m) throw new NotFoundError("Member");
    // An org-wide lead joining in their own discipline leads it on the project too.
    const isLead = m.isLead && m.role === role && isPageRoleSlot(role);
    const [row] = await tx
      .insert(projectMember)
      .values({ organizationId: ctx.organizationId, projectId, userId, role, isLead })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new ValidationError("Already on this project");
    await recordAudit(tx, scoped, {
      entity: "project_member",
      entityId: row.id,
      action: "project_member.add",
      projectId,
      after: { userId, role, isLead },
    });
    return row;
  });
}

export async function updateProjectMember(ctx: Ctx, projectMemberId: string, role: Role | null) {
  const pm = await db.query.projectMember.findFirst({
    where: and(
      eq(projectMember.id, projectMemberId),
      eq(projectMember.organizationId, ctx.organizationId),
    ),
  });
  if (!pm) throw new NotFoundError("Project member");
  const scoped = await projectCtx(ctx, pm.projectId);
  if (role === "org_admin") throw new ValidationError("Org admin is an organization role");
  await assertCanStaff(ctx, scoped, pm.projectId, pm.role as Role, ...(role ? [role] : []));
  if (pm.userId === ctx.userId && !can(scoped, "team:assign"))
    throw new ValidationError("Ask a PM or BA to change your own project access");

  return db.transaction(async (tx) => {
    if (role === null) {
      await tx.delete(projectMember).where(eq(projectMember.id, pm.id));
    } else {
      if (role === pm.role) return;
      // Leading is per discipline, so a role change drops the lead flag.
      await tx
        .update(projectMember)
        .set({ role, isLead: false, updatedAt: new Date() })
        .where(eq(projectMember.id, pm.id));
    }
    await recordAudit(tx, scoped, {
      entity: "project_member",
      entityId: pm.id,
      action: role === null ? "project_member.remove" : "project_member.role_change",
      projectId: pm.projectId,
      before: { userId: pm.userId, role: pm.role },
      after: role === null ? null : { userId: pm.userId, role },
    });
  });
}

/** Assign (or clear) a page owner. The owner must be able to reach the project. */
export async function assignPageOwner(
  ctx: Ctx,
  pageId: string,
  ownerId: string | null,
  reason?: string,
) {
  const p = await db.query.page.findFirst({
    columns: { id: true, projectId: true, ownerId: true },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, p.projectId);
  assertCan(scoped, "project:manage");

  if (ownerId) await assertProjectPerson(ctx, p.projectId, ownerId);
  if (p.ownerId === ownerId) return;

  await db.transaction(async (tx) => {
    await tx.update(page).set({ ownerId, updatedAt: new Date() }).where(eq(page.id, p.id));
    await recordAudit(tx, scoped, {
      entity: "page",
      entityId: p.id,
      action: "page.assign_owner",
      projectId: p.projectId,
      pageId: p.id,
      before: { ownerId: p.ownerId },
      after: { ownerId },
      reason: reason?.trim() || null,
    });
  });
}

/** Owners and bug assignees must be on the project (org admins and PMs always are). */
export async function assertProjectPerson(ctx: Ctx, projectId: string, userId: string) {
  const target = await db.query.member.findFirst({
    columns: { role: true },
    where: and(eq(member.organizationId, ctx.organizationId), eq(member.userId, userId)),
  });
  if (!target) throw new ValidationError("This person isn't a member of this organization");
  if (target.role === "org_admin" || target.role === "project_manager") return;
  const onProject = await db.query.projectMember.findFirst({
    columns: { id: true },
    where: and(
      eq(projectMember.organizationId, ctx.organizationId),
      eq(projectMember.projectId, projectId),
      eq(projectMember.userId, userId),
    ),
  });
  if (!onProject) throw new ValidationError("Add this person to the project first");
}

/** People who may own a page: project members plus org-wide admins and PMs. */
export async function ownerCandidates(ctx: Ctx, projectId: string) {
  const rows = await db
    .selectDistinctOn([user.id], {
      id: user.id,
      name: user.name,
      image: user.image,
      role: member.role,
    })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .leftJoin(
      projectMember,
      and(
        eq(projectMember.organizationId, member.organizationId),
        eq(projectMember.projectId, projectId),
        eq(projectMember.userId, member.userId),
      ),
    )
    .where(
      and(
        eq(member.organizationId, ctx.organizationId),
        or(inArray(member.role, ["org_admin", "project_manager"]), isNotNull(projectMember.id)),
      ),
    )
    .orderBy(user.id);
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Kickoff: before any page work starts, the BA records that the client approved the plan &
 * sitemap (and how — call, email, meeting notes), and the PM names the discipline leads.
 * Nobody can be put on a page until the client approval is recorded.
 */
export async function getKickoff(ctx: Ctx, projectId: string) {
  const scoped = await projectCtx(ctx, projectId);
  const [p] = await db
    .select({
      approvedAt: project.baselineApprovedAt,
      note: project.baselineNote,
      approvedBy: user.name,
    })
    .from(project)
    .leftJoin(user, eq(user.id, project.baselineApprovedById))
    .where(and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)));
  if (!p) throw new NotFoundError("Project");
  const leadRows = await db
    .select({ role: projectMember.role, name: user.name })
    .from(projectMember)
    .innerJoin(user, eq(user.id, projectMember.userId))
    .where(
      and(
        eq(projectMember.organizationId, ctx.organizationId),
        eq(projectMember.projectId, projectId),
        eq(projectMember.isLead, true),
      ),
    )
    .orderBy(asc(user.name));
  const leads = Object.fromEntries(
    PAGE_ROLE_SLOTS.map((s) => [s, leadRows.filter((r) => r.role === s).map((r) => r.name)]),
  ) as Record<(typeof PAGE_ROLE_SLOTS)[number], string[]>;
  return { ...p, leads, canRecord: can(scoped, "approval:design") };
}

export type Kickoff = Awaited<ReturnType<typeof getKickoff>>;

export async function recordKickoff(ctx: Ctx, projectId: string, note: string) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "approval:design");
  const how = note.trim();
  if (!how)
    throw new ValidationError("Note how the client approved the plan (call, email, meeting…)");
  return db.transaction(async (tx) => {
    const p = await lockProject(tx, ctx, projectId);
    if (p.baselineApprovedAt)
      throw new ValidationError("The client's plan approval is already recorded");
    const now = new Date();
    await tx
      .update(project)
      .set({
        baselineApprovedAt: now,
        baselineApprovedById: ctx.userId,
        baselineNote: how,
        updatedAt: now,
      })
      .where(eq(project.id, p.id));
    await recordAudit(tx, scoped, {
      entity: "project",
      entityId: p.id,
      action: "project.kickoff",
      projectId,
      before: { baselineApprovedAt: null },
      after: { baselineApprovedAt: now.toISOString(), note: how },
    });
  });
}

/** Withdraw a kickoff recorded by mistake (or the client retracted). Existing assignments stay. */
export async function clearKickoff(ctx: Ctx, projectId: string, reason: string) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "approval:design");
  const why = reason.trim();
  if (!why) throw new ValidationError("Say why the plan approval is being withdrawn");
  return db.transaction(async (tx) => {
    const p = await lockProject(tx, ctx, projectId);
    if (!p.baselineApprovedAt) return;
    await tx
      .update(project)
      .set({
        baselineApprovedAt: null,
        baselineApprovedById: null,
        baselineNote: null,
        updatedAt: new Date(),
      })
      .where(eq(project.id, p.id));
    await recordAudit(tx, scoped, {
      entity: "project",
      entityId: p.id,
      action: "project.kickoff_withdrawn",
      projectId,
      before: { baselineApprovedAt: p.baselineApprovedAt.toISOString(), note: p.baselineNote },
      after: { baselineApprovedAt: null },
      reason: why,
    });
  });
}

async function lockProject(tx: Tx, ctx: Ctx, projectId: string) {
  const [p] = await tx
    .select()
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)))
    .for("update");
  if (!p) throw new NotFoundError("Project");
  return p;
}
