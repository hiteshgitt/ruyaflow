import "server-only";
import { and, asc, eq, gt, ne, sql } from "drizzle-orm";
import { type Ctx, assertCan, can, ForbiddenError, isInternal } from "@/server/auth/permissions";
import { db, type Tx } from "@/server/db";
import { invitation, member, organization, projectMember, user } from "@/server/db/schema";
import { ROLES, type Role } from "@/server/db/schema/enums";
import { sendMail } from "@/server/mailer";
import { LEAD_LABEL, SLOT_LABEL, isPageRoleSlot } from "@/lib/team";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { notify } from "./notifications";
import { lowerLabel } from "@/lib/display";

/** Matches Better Auth's default invitation lifetime. */
const INVITE_TTL_MS = 48 * 60 * 60 * 1000;
/** Roles a project manager may hand out; only org admins create admins and PMs. */
const PRIVILEGED: readonly Role[] = ["org_admin", "project_manager"];

async function isOrgLead(ctx: Ctx) {
  if (!isPageRoleSlot(ctx.role)) return false;
  const m = await db.query.member.findFirst({
    columns: { isLead: true },
    where: and(eq(member.organizationId, ctx.organizationId), eq(member.userId, ctx.userId)),
  });
  return m?.isLead === true;
}

/**
 * Roles the caller may invite: admins any, PMs all but admin/PM, and an org-wide team lead
 * (e.g. the dev lead) only people of their own discipline.
 */
export async function inviteRoles(ctx: Ctx): Promise<Role[]> {
  if (ctx.role === "org_admin") return [...ROLES];
  if (ctx.role === "project_manager") return ROLES.filter((r) => !PRIVILEGED.includes(r));
  return (await isOrgLead(ctx)) ? [ctx.role] : [];
}

async function assertMayGrant(ctx: Ctx, role: Role) {
  const roles = await inviteRoles(ctx);
  if (roles.includes(role)) return;
  if (PRIVILEGED.includes(role))
    throw new ForbiddenError("member:manage", "Only org admins can grant this role");
  if (roles.length > 0)
    throw new ForbiddenError(
      "project:manage",
      `Leads can only invite ${lowerLabel(roleLabel(roles[0] as Role))}s`,
    );
  assertCan(ctx, "project:manage");
}

export async function listTeam(ctx: Ctx) {
  if (!isInternal(ctx)) throw new ForbiddenError("comment:internal", "Team is internal");
  const [members, invites] = await Promise.all([
    db
      .select({
        id: member.id,
        userId: member.userId,
        role: member.role,
        isLead: member.isLead,
        joinedAt: member.createdAt,
        name: user.name,
        email: user.email,
        image: user.image,
      })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(eq(member.organizationId, ctx.organizationId))
      .orderBy(asc(user.name)),
    db
      .select({
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        isLead: invitation.isLead,
        expiresAt: invitation.expiresAt,
        createdAt: invitation.createdAt,
      })
      .from(invitation)
      .where(
        and(eq(invitation.organizationId, ctx.organizationId), eq(invitation.status, "pending")),
      )
      .orderBy(asc(invitation.createdAt)),
  ]);
  const roles = await inviteRoles(ctx);
  return {
    members,
    // Expired invites stay listed so nobody assumes the person was told.
    invitations: invites.map((i) => ({ ...i, expired: i.expiresAt < new Date() })),
    can: {
      invite: roles.length > 0,
      inviteRoles: roles,
      manage: ctx.role === "org_admin",
      setLead: can(ctx, "project:manage"),
    },
  };
}
export type Team = Awaited<ReturnType<typeof listTeam>>;

/**
 * Public preview for the accept page. Looked up by the unguessable invitation id only, so it
 * reveals just what the email already told the recipient.
 */
export async function previewInvitation(invitationId: string) {
  const [row] = await db
    .select({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      organizationId: invitation.organizationId,
      orgName: organization.name,
    })
    .from(invitation)
    .innerJoin(organization, eq(organization.id, invitation.organizationId))
    .where(eq(invitation.id, invitationId))
    .limit(1);
  if (!row) return null;
  const state =
    row.status !== "pending"
      ? row.status
      : row.expiresAt < new Date()
        ? "expired"
        : ("pending" as string);
  return { ...row, state };
}

export async function inviteMember(
  ctx: Ctx,
  input: { email: string; role: Role; isLead?: boolean },
) {
  await assertMayGrant(ctx, input.role);
  const isLead = input.isLead === true;
  if (isLead) {
    // Same rule as setTeamLead: PMs/admins name leads, and only for a discipline.
    assertCan(ctx, "project:manage");
    if (!isPageRoleSlot(input.role))
      throw new ValidationError("Only designers, developers, QA and SEO members can be leads");
  }
  const email = input.email.trim().toLowerCase();

  const row = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: member.id })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(
        and(eq(member.organizationId, ctx.organizationId), eq(sql`lower(${user.email})`, email)),
      );
    if (existing) throw new ValidationError("That person is already a member");

    const pending = await tx.query.invitation.findFirst({
      columns: { id: true },
      where: and(
        eq(invitation.organizationId, ctx.organizationId),
        eq(invitation.email, email),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, new Date()),
      ),
    });
    if (pending) throw new ValidationError("An invitation is already pending for that email");

    const [inv] = await tx
      .insert(invitation)
      .values({
        id: crypto.randomUUID(),
        organizationId: ctx.organizationId,
        email,
        role: input.role,
        status: "pending",
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        inviterId: ctx.userId,
        isLead,
      })
      .returning();
    if (!inv) throw new Error("Insert failed");
    await recordAudit(tx, ctx, {
      entity: "invitation",
      entityId: inv.id,
      action: "member.invite",
      after: { email, role: input.role, isLead },
    });
    return inv;
  });

  const [org, inviter] = await Promise.all([
    db.query.organization.findFirst({
      columns: { name: true },
      where: eq(organization.id, ctx.organizationId),
    }),
    db.query.user.findFirst({ columns: { name: true }, where: eq(user.id, ctx.userId) }),
  ]);
  const orgName = org?.name ?? "your team";
  const url = `${process.env.BETTER_AUTH_URL}/accept-invitation/${row.id}`;
  const as = isLead && isPageRoleSlot(input.role) ? LEAD_LABEL[input.role] : roleLabel(input.role);
  await sendMail(
    email,
    `Join ${orgName} on RuyaFlow`,
    `<p>${escapeHtml(inviter?.name ?? "A teammate")} invited you to <strong>${escapeHtml(orgName)}</strong> as ${escapeHtml(as)}.</p><p><a href="${url}">Accept invitation</a></p>`,
    `${inviter?.name ?? "A teammate"} invited you to ${orgName} as ${as}: ${url}`,
  );
  return row;
}

export async function cancelInvitation(ctx: Ctx, invitationId: string) {
  return db.transaction(async (tx) => {
    const inv = await tx.query.invitation.findFirst({
      where: and(
        eq(invitation.id, invitationId),
        eq(invitation.organizationId, ctx.organizationId),
      ),
    });
    if (!inv || inv.status !== "pending") throw new NotFoundError("Invitation");
    await assertMayGrant(ctx, (inv.role ?? "viewer") as Role);
    await tx.update(invitation).set({ status: "canceled" }).where(eq(invitation.id, inv.id));
    await recordAudit(tx, ctx, {
      entity: "invitation",
      entityId: inv.id,
      action: "member.invite_cancel",
      before: { email: inv.email, role: inv.role, status: "pending" },
      after: { status: "canceled" },
    });
  });
}

async function loadMember(tx: Tx, ctx: Ctx, memberId: string) {
  const m = await tx.query.member.findFirst({
    where: and(eq(member.id, memberId), eq(member.organizationId, ctx.organizationId)),
  });
  if (!m) throw new NotFoundError("Member");
  if (m.userId === ctx.userId) throw new ValidationError("You can't change your own access");
  return m;
}

async function assertAnotherAdmin(tx: Tx, ctx: Ctx, memberId: string) {
  const [other] = await tx
    .select({ id: member.id })
    .from(member)
    .where(
      and(
        eq(member.organizationId, ctx.organizationId),
        eq(member.role, "org_admin"),
        ne(member.id, memberId),
      ),
    )
    .limit(1);
  if (!other) throw new ValidationError("The organization needs at least one admin");
}

export async function changeMemberRole(ctx: Ctx, memberId: string, role: Role, reason?: string) {
  assertCan(ctx, "member:manage");
  return db.transaction(async (tx) => {
    const m = await loadMember(tx, ctx, memberId);
    if (m.role === role) return m;
    if (m.role === "org_admin") await assertAnotherAdmin(tx, ctx, m.id);
    // Leading is per discipline, so a role change drops the org lead flag.
    const [row] = await tx
      .update(member)
      .set({ role, isLead: false })
      .where(eq(member.id, m.id))
      .returning();
    await recordAudit(tx, ctx, {
      entity: "member",
      entityId: m.id,
      action: "member.role_change",
      before: { userId: m.userId, role: m.role },
      after: { userId: m.userId, role },
      reason: reason?.trim() || null,
    });
    return row;
  });
}

/**
 * Marks an org-wide team lead for a discipline (design, development, QA, SEO). Leads can invite
 * people of their discipline and, once on a project, staff and assign them.
 */
export async function setTeamLead(ctx: Ctx, memberId: string, isLead: boolean) {
  assertCan(ctx, "project:manage");
  return db.transaction(async (tx) => {
    const m = await tx.query.member.findFirst({
      where: and(eq(member.id, memberId), eq(member.organizationId, ctx.organizationId)),
    });
    if (!m) throw new NotFoundError("Member");
    if (!isPageRoleSlot(m.role))
      throw new ValidationError("Only designers, developers, QA and SEO members can be leads");
    if (m.isLead === isLead) return;
    await tx
      .update(member)
      .set({ isLead })
      .where(and(eq(member.id, m.id), eq(member.organizationId, ctx.organizationId)));
    await recordAudit(tx, ctx, {
      entity: "member",
      entityId: m.id,
      action: "member.lead",
      before: { userId: m.userId, role: m.role, isLead: m.isLead },
      after: { userId: m.userId, role: m.role, isLead },
    });
    if (isLead)
      await notify(tx, ctx, [m.userId], {
        kind: "member.lead",
        title: `You're now the ${lowerLabel(LEAD_LABEL[m.role])}`,
        body: `You can invite ${lowerLabel(SLOT_LABEL[m.role])}s and add them to projects you lead.`,
        href: "/team",
      });
  });
}

/**
 * Called from the Better Auth accept hook: if the PM invited this person as their
 * discipline's lead, the new membership becomes the org-wide lead. Audited as the joiner.
 */
export async function applyInvitedLead(
  tx: Tx,
  invitationId: string,
  m: { id: string; organizationId: string; userId: string; role: string },
) {
  const inv = await tx.query.invitation.findFirst({
    columns: { isLead: true, inviterId: true },
    where: and(eq(invitation.id, invitationId), eq(invitation.organizationId, m.organizationId)),
  });
  if (!inv?.isLead || !isPageRoleSlot(m.role)) return;
  await tx
    .update(member)
    .set({ isLead: true })
    .where(and(eq(member.id, m.id), eq(member.organizationId, m.organizationId)));
  await recordAudit(
    tx,
    { organizationId: m.organizationId, userId: m.userId },
    {
      entity: "member",
      entityId: m.id,
      action: "member.lead",
      before: { userId: m.userId, role: m.role, isLead: false },
      after: { userId: m.userId, role: m.role, isLead: true },
      reason: `Invited as ${lowerLabel(LEAD_LABEL[m.role])}`,
    },
  );
}

export async function removeMember(ctx: Ctx, memberId: string, reason?: string) {
  assertCan(ctx, "member:manage");
  return db.transaction(async (tx) => {
    const m = await loadMember(tx, ctx, memberId);
    if (m.role === "org_admin") await assertAnotherAdmin(tx, ctx, m.id);
    // Project access goes with org membership; page ownership stays so the gap is visible.
    await tx
      .delete(projectMember)
      .where(
        and(
          eq(projectMember.organizationId, ctx.organizationId),
          eq(projectMember.userId, m.userId),
        ),
      );
    await tx.delete(member).where(eq(member.id, m.id));
    await recordAudit(tx, ctx, {
      entity: "member",
      entityId: m.id,
      action: "member.remove",
      before: { userId: m.userId, role: m.role },
      reason: reason?.trim() || null,
    });
  });
}

function roleLabel(role: Role) {
  const s = role.replaceAll("_", " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
