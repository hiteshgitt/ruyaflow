import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  LEAD_LABEL,
  PAGE_ROLE_SLOTS,
  type PageRoleSlot,
  SLOT_LABEL,
  canAssignSlot,
  isPageRoleSlot,
} from "@/lib/team";
import { type Ctx, assertCan, can, ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { page, pageAssignee, project, projectMember, user } from "@/server/db/schema";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { notify } from "./notifications";
import { closeOpenSessions, stageWorkLabel } from "./timers";
import { STAGE_SLOT } from "@/lib/time";
import { lowerLabel } from "@/lib/display";

const SLOT_FIELD = {
  designer: "designerId",
  developer: "developerId",
  qa: "qaId",
  seo: "seoId",
} as const;

/** Which slots the caller may fill on this project: all with team:assign, else the one they lead. */
export async function assignableSlots(
  ctx: Ctx,
  scoped: Ctx,
  projectId: string,
): Promise<PageRoleSlot[]> {
  if (can(scoped, "team:assign")) return [...PAGE_ROLE_SLOTS];
  if (!isPageRoleSlot(scoped.role)) return [];
  const lead = await db.query.projectMember.findFirst({
    columns: { id: true },
    where: and(
      eq(projectMember.organizationId, ctx.organizationId),
      eq(projectMember.projectId, projectId),
      eq(projectMember.userId, ctx.userId),
      eq(projectMember.role, scoped.role),
      eq(projectMember.isLead, true),
    ),
  });
  return lead ? [scoped.role] : [];
}

/** Project members who can fill each slot (their project role must match the slot). */
export async function slotCandidates(ctx: Ctx, projectId: string) {
  const rows = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
      role: projectMember.role,
      isLead: projectMember.isLead,
    })
    .from(projectMember)
    .innerJoin(user, eq(user.id, projectMember.userId))
    .where(
      and(
        eq(projectMember.organizationId, ctx.organizationId),
        eq(projectMember.projectId, projectId),
        inArray(projectMember.role, [...PAGE_ROLE_SLOTS]),
      ),
    )
    .orderBy(asc(user.name));
  const out = Object.fromEntries(PAGE_ROLE_SLOTS.map((s) => [s, [] as typeof rows])) as Record<
    PageRoleSlot,
    typeof rows
  >;
  for (const r of rows) if (isPageRoleSlot(r.role)) out[r.role].push(r);
  return out;
}

/**
 * Put a designer, developer, QA or SEO person on a page (or clear the slot). Admins, PMs and BAs
 * fill any slot; a team lead fills their own discipline's slot. The assignee is notified.
 */
export async function assignPageRole(
  ctx: Ctx,
  pageId: string,
  slot: PageRoleSlot,
  userId: string | null,
) {
  const p = await db.query.page.findFirst({
    columns: {
      id: true,
      key: true,
      name: true,
      projectId: true,
      stage: true,
      designerId: true,
      developerId: true,
      qaId: true,
      seoId: true,
    },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, p.projectId);
  const slots = await assignableSlots(ctx, scoped, p.projectId);
  if (!canAssignSlot({ teamAssign: can(scoped, "team:assign"), leadOf: slots }, slot))
    throw new ForbiddenError(
      "team:assign",
      `Only a PM, BA or the ${lowerLabel(LEAD_LABEL[slot])} can assign this`,
    );

  if (userId) await assertCanTakeSlot(ctx, p.projectId, slot, userId);
  const before = p[SLOT_FIELD[slot]];
  if (before === userId) return;

  await db.transaction(async (tx) => {
    await tx
      .update(page)
      .set({ [SLOT_FIELD[slot]]: userId, updatedAt: new Date() })
      .where(and(eq(page.id, p.id), eq(page.organizationId, ctx.organizationId)));
    // Promoted from "also on this page" to main holder: one row, not two.
    if (userId)
      await tx
        .delete(pageAssignee)
        .where(
          and(
            eq(pageAssignee.organizationId, ctx.organizationId),
            eq(pageAssignee.pageId, p.id),
            eq(pageAssignee.slot, slot),
            eq(pageAssignee.userId, userId),
          ),
        );
    await recordAudit(tx, scoped, {
      entity: "page",
      entityId: p.id,
      action: "page.assign_role",
      projectId: p.projectId,
      pageId: p.id,
      before: { slot, userId: before },
      after: { slot, userId },
    });
    // Is the page in this slot's stage right now? Then the work is theirs to start.
    const live = p.stage in STAGE_SLOT && STAGE_SLOT[p.stage as keyof typeof STAGE_SLOT] === slot;
    if (live && before)
      // The previous holder's running stage timer stops: the work moved to someone else.
      await closeOpenSessions(tx, ctx, { pageId: p.id, stage: p.stage }, "reassign", new Date(), {
        onlyUserId: before,
      });
    await notify(tx, ctx, [userId], {
      kind: "page.assigned",
      title: `You're the ${lowerLabel(SLOT_LABEL[slot])} on ${p.key} ${p.name}`,
      body: live
        ? `It's in ${lowerLabel(stageWorkLabel(p.stage))} now — start your timer when you begin.`
        : null,
      href: `/projects/${p.projectId}?page=${p.id}`,
      startTarget: live ? { kind: "stage", pageId: p.id } : null,
    });
  });
}

/** Mark a designer, developer, QA or SEO member as their discipline's lead on this project. */
export async function setProjectLead(ctx: Ctx, projectMemberId: string, isLead: boolean) {
  const pm = await db.query.projectMember.findFirst({
    where: and(
      eq(projectMember.id, projectMemberId),
      eq(projectMember.organizationId, ctx.organizationId),
    ),
  });
  if (!pm) throw new NotFoundError("Project member");
  const scoped = await projectCtx(ctx, pm.projectId);
  assertCan(scoped, "team:assign");
  if (!isPageRoleSlot(pm.role))
    throw new ValidationError("Only designers, developers, QA and SEO members can be leads");
  if (pm.isLead === isLead) return;

  await db.transaction(async (tx) => {
    await tx
      .update(projectMember)
      .set({ isLead, updatedAt: new Date() })
      .where(
        and(eq(projectMember.id, pm.id), eq(projectMember.organizationId, ctx.organizationId)),
      );
    await recordAudit(tx, scoped, {
      entity: "project_member",
      entityId: pm.id,
      action: "project_member.lead",
      projectId: pm.projectId,
      before: { userId: pm.userId, role: pm.role, isLead: pm.isLead },
      after: { userId: pm.userId, role: pm.role, isLead },
    });
    if (isLead && isPageRoleSlot(pm.role))
      await notify(tx, ctx, [pm.userId], {
        kind: "project.lead",
        title: `You're the ${lowerLabel(LEAD_LABEL[pm.role])} on this project`,
        body: `You can now assign ${lowerLabel(SLOT_LABEL[pm.role])}s to pages.`,
        href: `/projects/${pm.projectId}`,
      });
  });
}

/** Kickoff approved, and the person has this discipline on the project. */
async function assertCanTakeSlot(ctx: Ctx, projectId: string, slot: PageRoleSlot, userId: string) {
  // Kickoff first: nobody starts on a page before the client has approved the plan.
  const proj = await db.query.project.findFirst({
    columns: { baselineApprovedAt: true },
    where: and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)),
  });
  if (!proj?.baselineApprovedAt)
    throw new ValidationError(
      "Record the client's approval of the plan & sitemap first (Plan & team → Kickoff)",
    );
  const m = await db.query.projectMember.findFirst({
    columns: { role: true },
    where: and(
      eq(projectMember.organizationId, ctx.organizationId),
      eq(projectMember.projectId, projectId),
      eq(projectMember.userId, userId),
    ),
  });
  if (!m) throw new ValidationError("Add this person to the project first");
  if (m.role !== slot)
    throw new ValidationError(
      `Only people with the ${SLOT_LABEL[slot]} role on this project can take this slot`,
    );
}

async function pageForSlotChange(ctx: Ctx, pageId: string, slot: PageRoleSlot) {
  const p = await db.query.page.findFirst({
    columns: {
      id: true,
      key: true,
      name: true,
      projectId: true,
      stage: true,
      designerId: true,
      developerId: true,
      qaId: true,
      seoId: true,
    },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, p.projectId);
  const slots = await assignableSlots(ctx, scoped, p.projectId);
  if (!canAssignSlot({ teamAssign: can(scoped, "team:assign"), leadOf: slots }, slot))
    throw new ForbiddenError(
      "team:assign",
      `Only a PM, BA or the ${lowerLabel(LEAD_LABEL[slot])} can assign this`,
    );
  const live = p.stage in STAGE_SLOT && STAGE_SLOT[p.stage as keyof typeof STAGE_SLOT] === slot;
  return { p, scoped, live };
}

/**
 * Add another person beside a slot's main holder (e.g. a second developer on one page). Same
 * rules as the main slot; they get the hand-over notice and can time the stage.
 */
export async function addPageAssignee(
  ctx: Ctx,
  pageId: string,
  slot: PageRoleSlot,
  userId: string,
) {
  const { p, scoped, live } = await pageForSlotChange(ctx, pageId, slot);
  await assertCanTakeSlot(ctx, p.projectId, slot, userId);
  if (p[SLOT_FIELD[slot]] === userId)
    throw new ValidationError(`They're already the main ${lowerLabel(SLOT_LABEL[slot])} here`);
  await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(pageAssignee)
      .values({
        organizationId: ctx.organizationId,
        pageId: p.id,
        slot,
        userId,
        addedById: ctx.userId,
      })
      .onConflictDoNothing()
      .returning({ id: pageAssignee.id });
    if (inserted.length === 0) return; // already on the page
    await recordAudit(tx, scoped, {
      entity: "page",
      entityId: p.id,
      action: "page.add_assignee",
      projectId: p.projectId,
      pageId: p.id,
      after: { slot, userId },
    });
    await notify(tx, ctx, [userId], {
      kind: "page.assigned",
      title: `You're also a ${lowerLabel(SLOT_LABEL[slot])} on ${p.key} ${p.name}`,
      body: live
        ? `It's in ${lowerLabel(stageWorkLabel(p.stage))} now — start your timer when you begin.`
        : null,
      href: `/projects/${p.projectId}?page=${p.id}`,
      startTarget: live ? { kind: "stage", pageId: p.id } : null,
    });
  });
}

/** Take an extra person off a page's slot; their running stage timer there stops. */
export async function removePageAssignee(
  ctx: Ctx,
  pageId: string,
  slot: PageRoleSlot,
  userId: string,
) {
  const { p, scoped, live } = await pageForSlotChange(ctx, pageId, slot);
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(pageAssignee)
      .where(
        and(
          eq(pageAssignee.organizationId, ctx.organizationId),
          eq(pageAssignee.pageId, p.id),
          eq(pageAssignee.slot, slot),
          eq(pageAssignee.userId, userId),
        ),
      )
      .returning({ id: pageAssignee.id });
    if (removed.length === 0) return;
    await recordAudit(tx, scoped, {
      entity: "page",
      entityId: p.id,
      action: "page.remove_assignee",
      projectId: p.projectId,
      pageId: p.id,
      before: { slot, userId },
    });
    if (live)
      await closeOpenSessions(tx, ctx, { pageId: p.id, stage: p.stage }, "reassign", new Date(), {
        onlyUserId: userId,
      });
  });
}
