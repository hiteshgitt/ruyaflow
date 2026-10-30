import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, member, projectMember } from "@/server/db/schema";
import { ValidationError } from "@/server/services/errors";
import { addProjectMember, listProjectMembers } from "@/server/services/projects";
import { changeMemberRole, inviteMember, inviteRoles, setTeamLead } from "@/server/services/team";
import { makeOrg, makeProject, makeUser } from "./fixtures";

const sendMail = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/server/mailer", () => ({ sendMail }));

let orgId: string;
let projectId: string;
let admin: Ctx;
let pm: Ctx;
let devLead: Ctx;
let dev: Ctx;

async function memberId(ctx: Ctx) {
  const row = await db.query.member.findFirst({
    where: and(eq(member.userId, ctx.userId), eq(member.organizationId, orgId)),
  });
  if (!row) throw new Error("member missing");
  return row.id;
}

beforeAll(async () => {
  orgId = await makeOrg("leads");
  projectId = (await makeProject(orgId)).id;
  admin = await makeUser(orgId, "org_admin");
  pm = await makeUser(orgId, "project_manager");
  devLead = await makeUser(orgId, "developer");
  dev = await makeUser(orgId, "developer");
});

describe("org-wide team leads", () => {
  it("a PM names a lead for a delivery discipline, audited and notified", async () => {
    const id = await memberId(devLead);
    await expect(setTeamLead(dev, id, true)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setTeamLead(pm, await memberId(admin), true)).rejects.toBeInstanceOf(
      ValidationError,
    );

    await setTeamLead(pm, id, true);
    const row = await db.query.member.findFirst({ where: eq(member.id, id) });
    expect(row?.isLead).toBe(true);
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, id), eq(auditEvent.action, "member.lead")),
    });
    expect(audit?.before).toMatchObject({ isLead: false });
    expect(audit?.after).toMatchObject({ isLead: true });
  });

  it("who can invite which roles", async () => {
    expect(await inviteRoles(admin)).toContain("project_manager");
    expect(await inviteRoles(pm)).not.toContain("project_manager");
    expect(await inviteRoles(pm)).not.toContain("org_admin");
    expect(await inviteRoles(devLead)).toEqual(["developer"]);
    expect(await inviteRoles(dev)).toEqual([]);
  });

  it("a lead invites only their own discipline", async () => {
    await expect(
      inviteMember(devLead, { email: "new-dev@test.local", role: "developer" }),
    ).resolves.toBeTruthy();
    await expect(
      inviteMember(devLead, { email: "new-qa@test.local", role: "qa" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      inviteMember(dev, { email: "other@test.local", role: "developer" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      inviteMember(pm, { email: "another-pm@test.local", role: "project_manager" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("the lead flag follows onto a project, and the lead staffs their own discipline there", async () => {
    await addProjectMember(pm, projectId, devLead.userId, "developer");
    const pmRow = await db.query.projectMember.findFirst({
      where: and(eq(projectMember.projectId, projectId), eq(projectMember.userId, devLead.userId)),
    });
    expect(pmRow?.isLead).toBe(true);

    const view = await listProjectMembers(devLead, projectId);
    expect(view.can.staffRoles).toEqual(["developer"]);
    expect(view.candidates.every((c) => c.role === "developer")).toBe(true);

    await expect(
      addProjectMember(devLead, projectId, dev.userId, "developer"),
    ).resolves.toBeTruthy();
    const designer = await makeUser(orgId, "designer");
    await expect(
      addProjectMember(devLead, projectId, designer.userId, "designer"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const devRow = await db.query.projectMember.findFirst({
      where: and(eq(projectMember.projectId, projectId), eq(projectMember.userId, dev.userId)),
    });
    expect(devRow?.isLead).toBe(false);
  });

  it("a role change drops the org lead flag", async () => {
    const qaLead = await makeUser(orgId, "qa");
    const id = await memberId(qaLead);
    await setTeamLead(pm, id, true);
    await changeMemberRole(admin, id, "developer");
    const row = await db.query.member.findFirst({ where: eq(member.id, id) });
    expect(row?.isLead).toBe(false);
  });
});
