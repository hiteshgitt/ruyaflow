import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, page, projectMember } from "@/server/db/schema";
import type { Role } from "@/server/db/schema/enums";
import { assignPageRole, assignableSlots, setProjectLead } from "@/server/services/assignments";
import { projectCtx } from "@/server/services/access";
import { ValidationError } from "@/server/services/errors";
import { addProjectMember, updateProjectMember } from "@/server/services/projects";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

const sendMail = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/server/mailer", () => ({ sendMail }));

let orgId: string;
let projectId: string;
let pageId: string;
let ba: Ctx;
let devLead: Ctx;
let dev: Ctx;
let designer: Ctx;
const memberIds = new Map<string, string>();

async function join(ctx: Ctx, role: Role = ctx.role) {
  const [row] = await db
    .insert(projectMember)
    .values({ organizationId: orgId, projectId, userId: ctx.userId, role })
    .returning({ id: projectMember.id });
  if (!row) throw new Error("project member insert failed");
  memberIds.set(ctx.userId, row.id);
  return row.id;
}

beforeAll(async () => {
  orgId = await makeOrg("assign");
  projectId = (await makeProject(orgId, { baselineApproved: true })).id;
  pageId = (await makePage(orgId, projectId)).id;
  ba = await makeUser(orgId, "business_analyst");
  devLead = await makeUser(orgId, "developer");
  dev = await makeUser(orgId, "developer");
  designer = await makeUser(orgId, "designer");
  for (const c of [ba, devLead, dev, designer]) await join(c);
});

const slotsFor = async (ctx: Ctx) =>
  assignableSlots(ctx, await projectCtx(ctx, projectId), projectId);

describe("team leads and page assignment", () => {
  it("only staffers can name leads, and only for designer/developer/QA/SEO members", async () => {
    const leadRow = memberIds.get(devLead.userId) ?? "";
    await expect(setProjectLead(dev, leadRow, true)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setProjectLead(ba, memberIds.get(ba.userId) ?? "", true)).rejects.toBeInstanceOf(
      ValidationError,
    );

    await setProjectLead(ba, leadRow, true);
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, leadRow), eq(auditEvent.action, "project_member.lead")),
    });
    expect(audit?.after).toMatchObject({ isLead: true, role: "developer" });
  });

  it("a BA fills any slot; a lead only their own; other members none", async () => {
    expect(await slotsFor(ba)).toEqual(["designer", "developer", "qa", "seo"]);
    expect(await slotsFor(devLead)).toEqual(["developer"]);
    expect(await slotsFor(dev)).toEqual([]);

    await assignPageRole(ba, pageId, "designer", designer.userId);
    await assignPageRole(devLead, pageId, "developer", dev.userId);
    await expect(assignPageRole(devLead, pageId, "designer", null)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(assignPageRole(dev, pageId, "developer", dev.userId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    const p = await db.query.page.findFirst({ where: eq(page.id, pageId) });
    expect(p?.designerId).toBe(designer.userId);
    expect(p?.developerId).toBe(dev.userId);
    const audits = await db.query.auditEvent.findMany({
      where: and(eq(auditEvent.pageId, pageId), eq(auditEvent.action, "page.assign_role")),
    });
    expect(audits).toHaveLength(2);
  });

  it("the assignee must hold the matching role on the project", async () => {
    await expect(assignPageRole(ba, pageId, "developer", designer.userId)).rejects.toBeInstanceOf(
      ValidationError,
    );
    const outsider = await makeUser(orgId, "developer");
    await expect(assignPageRole(ba, pageId, "developer", outsider.userId)).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("a role change drops the lead flag", async () => {
    const qaUser = await makeUser(orgId, "qa");
    const row = await join(qaUser, "qa");
    await setProjectLead(ba, row, true);
    expect(await slotsFor(qaUser)).toEqual(["qa"]);
    await updateProjectMember(ba, row, "developer");
    expect(await slotsFor(qaUser)).toEqual([]);
  });

  it("a BA staffs only designer, developer, QA and SEO people", async () => {
    const newDev = await makeUser(orgId, "developer");
    await expect(addProjectMember(ba, projectId, newDev.userId, "developer")).resolves.toBeTruthy();
    const newPm = await makeUser(orgId, "project_manager");
    await expect(
      addProjectMember(ba, projectId, newPm.userId, "project_manager"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const client = await makeUser(orgId, "client_reviewer");
    await expect(
      addProjectMember(ba, projectId, client.userId, "client_reviewer"),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
