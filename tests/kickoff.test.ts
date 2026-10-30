import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, invitation, project, projectMember } from "@/server/db/schema";
import { recordApproval } from "@/server/services/approvals";
import { assignPageRole } from "@/server/services/assignments";
import { ValidationError } from "@/server/services/errors";
import { setPageLink } from "@/server/services/links";
import { clearKickoff, getKickoff, recordKickoff } from "@/server/services/projects";
import { inviteMember } from "@/server/services/team";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

const sendMail = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/server/mailer", () => ({ sendMail }));

let orgId: string;
let pm: Ctx;
let ba: Ctx;
let dev: Ctx;
let designer: Ctx;

async function join(ctx: Ctx, projectId: string) {
  await db
    .insert(projectMember)
    .values({ organizationId: orgId, projectId, userId: ctx.userId, role: ctx.role });
}

beforeAll(async () => {
  orgId = await makeOrg("kickoff");
  pm = await makeUser(orgId, "project_manager");
  ba = await makeUser(orgId, "business_analyst");
  dev = await makeUser(orgId, "developer");
  designer = await makeUser(orgId, "designer");
});

describe("project kickoff (client approved plan & sitemap)", () => {
  it("only the BA/PM records it, with a note on how the client approved", async () => {
    const p = await makeProject(orgId);
    await join(ba, p.id);
    await join(dev, p.id);
    await expect(recordKickoff(dev, p.id, "Email")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(recordKickoff(ba, p.id, "   ")).rejects.toBeInstanceOf(ValidationError);
    expect((await getKickoff(dev, p.id)).canRecord).toBe(false);

    await recordKickoff(ba, p.id, "Client approved the sitemap on a call");
    const k = await getKickoff(ba, p.id);
    expect(k.approvedAt).toBeInstanceOf(Date);
    expect(k.note).toBe("Client approved the sitemap on a call");
    expect(k.canRecord).toBe(true);
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, p.id), eq(auditEvent.action, "project.kickoff")),
    });
    expect(audit?.actorId).toBe(ba.userId);
    await expect(recordKickoff(ba, p.id, "Again")).rejects.toBeInstanceOf(ValidationError);
  });

  it("withdrawing needs a reason and is audited", async () => {
    const p = await makeProject(orgId, { baselineApproved: true });
    await expect(clearKickoff(pm, p.id, " ")).rejects.toBeInstanceOf(ValidationError);
    await clearKickoff(pm, p.id, "Client changed the sitemap");
    const row = await db.query.project.findFirst({ where: eq(project.id, p.id) });
    expect(row?.baselineApprovedAt).toBeNull();
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, p.id), eq(auditEvent.action, "project.kickoff_withdrawn")),
    });
    expect(audit?.reason).toBe("Client changed the sitemap");
  });

  it("blocks assigning people to pages until kickoff is recorded", async () => {
    const p = await makeProject(orgId);
    await join(designer, p.id);
    const pg = await makePage(orgId, p.id);
    await expect(assignPageRole(pm, pg.id, "designer", designer.userId)).rejects.toBeInstanceOf(
      ValidationError,
    );
    await recordKickoff(pm, p.id, "Signed proposal");
    await assignPageRole(pm, pg.id, "designer", designer.userId);
  });
});

describe("client design approval recorded by the BA", () => {
  it("requires a note on how the client approved", async () => {
    const p = await makeProject(orgId, { baselineApproved: true });
    await join(ba, p.id);
    await join(designer, p.id);
    const pg = await makePage(orgId, p.id);
    await setPageLink(designer, pg.id, "design", "https://figma.com/file/kickoff");
    await expect(
      recordApproval(ba, pg.id, { scope: "design", decision: "approved" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      recordApproval(ba, pg.id, {
        scope: "design",
        decision: "approved",
        comment: "Client approved over email",
      }),
    ).resolves.toBeTruthy();
  });
});

describe("inviting someone as a team lead", () => {
  it("a PM invites a discipline lead; the flag is stored on the invitation", async () => {
    const inv = await inviteMember(pm, {
      email: "dev.lead@example.com",
      role: "developer",
      isLead: true,
    });
    const row = await db.query.invitation.findFirst({ where: eq(invitation.id, inv.id) });
    expect(row?.isLead).toBe(true);
  });

  it("only disciplines can be leads, and only PMs/admins name them", async () => {
    await expect(
      inviteMember(pm, { email: "ba.lead@example.com", role: "business_analyst", isLead: true }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      inviteMember(ba, { email: "qa.lead@example.com", role: "qa", isLead: true }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
