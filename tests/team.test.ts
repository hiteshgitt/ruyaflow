import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, invitation, member, page, projectMember } from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import {
  addPages,
  addProjectMember,
  assignPageOwner,
  createProject,
  findDuplicatePages,
  listProjectMembers,
  setProjectCategory,
  updateProjectMember,
} from "@/server/services/projects";
import {
  cancelInvitation,
  changeMemberRole,
  inviteMember,
  listTeam,
  previewInvitation,
  removeMember,
} from "@/server/services/team";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

const sendMail = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/server/mailer", () => ({ sendMail }));

let admin: Ctx;
let pm: Ctx;
let dev: Ctx;
let other: Ctx;

beforeAll(async () => {
  const org = await makeOrg("team");
  admin = await makeUser(org, "org_admin");
  pm = await makeUser(org, "project_manager");
  dev = await makeUser(org, "developer");
  other = await makeUser(await makeOrg("team-other"), "org_admin");
});

async function memberId(ctx: Ctx) {
  const m = await db.query.member.findFirst({
    where: and(eq(member.organizationId, ctx.organizationId), eq(member.userId, ctx.userId)),
  });
  if (!m) throw new Error("member missing");
  return m.id;
}

describe("invitations", () => {
  it("invites, emails and audits; preview shows the pending invite", async () => {
    const inv = await inviteMember(pm, { email: " New.BA@Example.com ", role: "business_analyst" });
    expect(inv.email).toBe("new.ba@example.com");
    expect(sendMail).toHaveBeenCalledWith(
      "new.ba@example.com",
      expect.any(String),
      expect.stringContaining(inv.id),
      expect.any(String),
    );
    const preview = await previewInvitation(inv.id);
    expect(preview?.state).toBe("pending");
    const audit = await db.query.auditEvent.findFirst({ where: eq(auditEvent.entityId, inv.id) });
    expect(audit?.action).toBe("member.invite");
  });

  it("rejects duplicates and existing members", async () => {
    await inviteMember(admin, { email: "dup@example.com", role: "qa" });
    await expect(
      inviteMember(admin, { email: "dup@example.com", role: "qa" }),
    ).rejects.toBeInstanceOf(ValidationError);
    const existing = await db.query.user.findFirst({
      where: (u, { eq: e }) => e(u.id, dev.userId),
    });
    await expect(
      inviteMember(admin, { email: existing?.email ?? "", role: "qa" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("only org admins grant admin or PM; others cannot invite", async () => {
    await expect(
      inviteMember(pm, { email: "boss@example.com", role: "org_admin" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      inviteMember(pm, { email: "pm2@example.com", role: "project_manager" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      inviteMember(dev, { email: "x@example.com", role: "viewer" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("cancels, after which the preview reports it", async () => {
    const inv = await inviteMember(admin, { email: "cancel@example.com", role: "designer" });
    await cancelInvitation(pm, inv.id);
    expect((await previewInvitation(inv.id))?.state).toBe("canceled");
    await expect(cancelInvitation(pm, inv.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("reports expired invitations as expired", async () => {
    const inv = await inviteMember(admin, { email: "late@example.com", role: "qa" });
    await db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invitation.id, inv.id));
    expect((await previewInvitation(inv.id))?.state).toBe("expired");
    expect((await listTeam(admin)).invitations.find((i) => i.id === inv.id)?.expired).toBe(true);
  });
});

describe("member roles", () => {
  it("refuses to demote or remove the last admin", async () => {
    const org = await makeOrg("last");
    const a1 = await makeUser(org, "org_admin");
    const a2 = await makeUser(org, "org_admin");
    await removeMember(a1, await memberId(a2), "Left the company");
    const a3 = await makeUser(org, "org_admin");
    await changeMemberRole(a3, await memberId(a1), "viewer");
    // a3 is the only admin left; even a stale admin session can't take it away.
    const helper = { ...a3, userId: a1.userId, role: "org_admin" as const };
    await expect(changeMemberRole(helper, await memberId(a3), "qa")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("cannot change your own access; PMs cannot change roles", async () => {
    await expect(changeMemberRole(admin, await memberId(admin), "qa")).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(changeMemberRole(pm, await memberId(dev), "qa")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("removing a member drops project access but keeps page ownership visible", async () => {
    const leaver = await makeUser(admin.organizationId, "designer");
    const p = await makeProject(admin.organizationId);
    await addProjectMember(admin, p.id, leaver.userId, "designer");
    const pg = await makePage(admin.organizationId, p.id);
    await assignPageOwner(admin, pg.id, leaver.userId);
    await removeMember(admin, await memberId(leaver));
    const rows = await db
      .select()
      .from(projectMember)
      .where(eq(projectMember.userId, leaver.userId));
    expect(rows).toHaveLength(0);
    const after = await db.query.page.findFirst({ where: eq(page.id, pg.id) });
    expect(after?.ownerId).toBe(leaver.userId);
  });
});

describe("projects and pages", () => {
  it("creates a project with audit; non-managers cannot", async () => {
    const p = await createProject(pm, {
      name: " Acme site ",
      category: "landing_page",
      targetLaunchDate: "2026-12-01",
    });
    expect(p.name).toBe("Acme site");
    expect(p.category).toBe("landing_page");
    const audit = await db.query.auditEvent.findFirst({ where: eq(auditEvent.entityId, p.id) });
    expect(audit?.action).toBe("project.create");
    await expect(createProject(dev, { name: "Nope", category: "website" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      createProject(pm, {
        name: "Backwards",
        category: "website",
        startDate: "2026-12-01",
        targetLaunchDate: "2026-11-01",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("retags project category with audit", async () => {
    const p = await createProject(pm, { name: "Retag", category: "website" });
    const updated = await setProjectCategory(pm, p.id, "daily_changes");
    expect(updated.category).toBe("daily_changes");
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, p.id), eq(auditEvent.action, "project.category_set")),
    });
    expect(audit?.before).toMatchObject({ category: "website" });
    expect(audit?.after).toMatchObject({ category: "daily_changes" });
    await expect(setProjectCategory(dev, p.id, "landing_page")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("adds pages with sequential keys across calls", async () => {
    const p = await createProject(pm, { name: "Keys", category: "website" });
    const first = await addPages(pm, p.id, [
      { name: "Home" },
      { name: "About", path: "/about" },
      { name: "  " },
    ]);
    const second = await addPages(pm, p.id, [{ name: "Contact" }]);
    expect([...first, ...second].map((r) => r.key)).toEqual(["PG-001", "PG-002", "PG-003"]);
    await expect(addPages(pm, p.id, [{ name: " " }])).rejects.toBeInstanceOf(ValidationError);
  });

  it("refuses duplicate pages until confirmed; different pages go through", async () => {
    const p = await createProject(pm, { name: "Dups", category: "daily_changes" });
    await addPages(pm, p.id, [{ name: "Careers", path: "/careers" }]);
    const dups = await findDuplicatePages(pm, p.id, [
      { name: "careers" },
      { name: "Careers detail", path: "/careers/dev" },
    ]);
    expect(dups).toEqual([
      expect.objectContaining({
        name: "careers",
        on: "name",
        existing: expect.objectContaining({ key: "PG-001" }),
      }),
    ]);
    await expect(addPages(pm, p.id, [{ name: " Careers " }])).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(addPages(pm, p.id, [{ name: "Jobs", path: "/careers/" }])).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(addPages(pm, p.id, [{ name: "Blog" }, { name: "blog" }])).rejects.toBeInstanceOf(
      ValidationError,
    );
    // A refused batch creates nothing and burns no keys.
    expect((await addPages(pm, p.id, [{ name: "Careers detail" }]))[0]?.key).toBe("PG-002");
    expect(
      (await addPages(pm, p.id, [{ name: "Careers" }], { allowDuplicates: true }))[0]?.key,
    ).toBe("PG-003");
  });

  it("owner must be on the project unless admin or PM", async () => {
    const p = await makeProject(admin.organizationId);
    const pg = await makePage(admin.organizationId, p.id);
    await expect(assignPageOwner(pm, pg.id, dev.userId)).rejects.toBeInstanceOf(ValidationError);
    await addProjectMember(pm, p.id, dev.userId, "developer");
    await assignPageOwner(pm, pg.id, dev.userId, "Frontend lead");
    await assignPageOwner(pm, pg.id, pm.userId);
    await expect(assignPageOwner(pm, pg.id, other.userId)).rejects.toBeInstanceOf(ValidationError);
    const audits = await db.select().from(auditEvent).where(eq(auditEvent.pageId, pg.id));
    expect(audits.filter((e) => e.action === "page.assign_owner")).toHaveLength(2);
  });

  it("manages project members; org admin is not a project role", async () => {
    const p = await makeProject(admin.organizationId);
    const ba = await makeUser(admin.organizationId, "business_analyst");
    const row = await addProjectMember(pm, p.id, ba.userId, "business_analyst");
    await expect(addProjectMember(pm, p.id, ba.userId, "business_analyst")).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(addProjectMember(pm, p.id, dev.userId, "org_admin")).rejects.toBeInstanceOf(
      ValidationError,
    );

    const list = await listProjectMembers(pm, p.id);
    expect(list.members.map((m) => m.userId)).toContain(ba.userId);
    expect(list.orgWide.map((m) => m.userId)).toEqual(
      expect.arrayContaining([admin.userId, pm.userId]),
    );
    expect(list.candidates.map((m) => m.userId)).toContain(dev.userId);

    await updateProjectMember(pm, row.id, "qa");
    await updateProjectMember(pm, row.id, null);
    expect((await listProjectMembers(pm, p.id)).members).toHaveLength(0);
    await expect(addProjectMember(dev, p.id, dev.userId, "developer")).rejects.toThrow();
  });
});

describe("tenant isolation — team and project membership", () => {
  it("never reaches another org's members, invitations or projects", async () => {
    const inv = await inviteMember(admin, { email: "iso@example.com", role: "qa" });
    await expect(cancelInvitation(other, inv.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(changeMemberRole(other, await memberId(dev), "qa")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(removeMember(other, await memberId(dev))).rejects.toBeInstanceOf(NotFoundError);

    const team = await listTeam(other);
    expect(team.members.map((m) => m.userId)).not.toContain(dev.userId);
    expect(team.invitations.map((i) => i.id)).not.toContain(inv.id);

    const p = await makeProject(admin.organizationId);
    const pg = await makePage(admin.organizationId, p.id);
    const row = await addProjectMember(admin, p.id, dev.userId, "developer");
    await expect(listProjectMembers(other, p.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(addPages(other, p.id, [{ name: "Injected" }])).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(findDuplicatePages(other, p.id, [{ name: pg.name }])).rejects.toBeInstanceOf(
      NotFoundError,
    );
    // Another org's pages never count as duplicates of yours.
    const theirs = await makeProject(other.organizationId);
    expect(await findDuplicatePages(other, theirs.id, [{ name: pg.name }])).toEqual([]);
    await expect(addProjectMember(other, p.id, other.userId, "developer")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(updateProjectMember(other, row.id, null)).rejects.toBeInstanceOf(NotFoundError);
    await expect(assignPageOwner(other, pg.id, other.userId)).rejects.toBeInstanceOf(NotFoundError);
    // Can't add a member of another org to your own project either.
    const mine = await makeProject(other.organizationId);
    await expect(addProjectMember(other, mine.id, dev.userId, "developer")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
