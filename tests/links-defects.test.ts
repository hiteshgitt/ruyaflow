import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { type Ctx, ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, projectMember } from "@/server/db/schema";
import {
  assignDefect,
  listDefects,
  reportDefect,
  updateDefectStatus,
} from "@/server/services/defects";
import { ValidationError } from "@/server/services/errors";
import { setPageLink } from "@/server/services/links";
import { getPageDetail } from "@/server/services/pages";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

let orgId: string;
let projectId: string;
let pm: Ctx;
let dev: Ctx;
let designer: Ctx;
let qa: Ctx;
let client: Ctx;

beforeAll(async () => {
  orgId = await makeOrg("links");
  projectId = (await makeProject(orgId)).id;
  pm = await makeUser(orgId, "project_manager");
  dev = await makeUser(orgId, "developer");
  designer = await makeUser(orgId, "designer");
  qa = await makeUser(orgId, "qa");
  client = await makeUser(orgId, "client_reviewer");
  await db.insert(projectMember).values(
    (
      [
        [pm, "project_manager"],
        [dev, "developer"],
        [designer, "designer"],
        [qa, "qa"],
        [client, "client_reviewer"],
      ] as const
    ).map(([c, role]) => ({ organizationId: orgId, projectId, userId: c.userId, role })),
  );
});

describe("page links", () => {
  it("only accepts http(s) links", async () => {
    const p = await makePage(orgId, projectId);
    await expect(setPageLink(designer, p.id, "design", "figma.com/file/x")).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      setPageLink(designer, p.id, "design", "javascript:alert(1)"),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("designers set Figma, developers set staging — not the other way round", async () => {
    const p = await makePage(orgId, projectId);
    await expect(setPageLink(dev, p.id, "design", "https://figma.com/a")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      setPageLink(designer, p.id, "build", "https://staging.example.com"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      setPageLink(client, p.id, "build", "https://staging.example.com"),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("each new link is a new version; the same link is a no-op", async () => {
    const p = await makePage(orgId, projectId);
    expect(await setPageLink(dev, p.id, "build", "https://staging.example.com/a")).toEqual({
      changed: true,
      invalidatedApprovals: 0,
    });
    expect(await setPageLink(dev, p.id, "build", "https://staging.example.com/a")).toEqual({
      changed: false,
      invalidatedApprovals: 0,
    });
    await setPageLink(dev, p.id, "build", "https://staging.example.com/b");
    const d = await getPageDetail(pm, p.id);
    expect(d.evidence?.buildUrl).toBe("https://staging.example.com/b");
    const links = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.pageId, p.id), eq(auditEvent.action, "artifact.link")));
    expect(links).toHaveLength(2);
  });
});

describe("bug sheet", () => {
  it("allocates BUG keys and pins the bug to the staging version", async () => {
    const p = await makePage(orgId, projectId, { stage: "qa" });
    await setPageLink(dev, p.id, "build", "https://staging.example.com/bugs");
    const one = await reportDefect(qa, p.id, { title: "Button misaligned", severity: "minor" });
    const two = await reportDefect(qa, p.id, { title: "Form 500s", severity: "critical" });
    expect(one.key).toMatch(/^BUG-\d{3,}$/);
    expect(Number(two.key.slice(4))).toBe(Number(one.key.slice(4)) + 1);
    expect(one.artifactVersionId).not.toBeNull();

    const sheet = await listDefects(pm, projectId);
    const row = sheet.rows.find((r) => r.id === one.id);
    expect(row).toMatchObject({
      pageId: p.id,
      buildUrl: "https://staging.example.com/bugs",
      buildVersion: 1,
    });
  });

  it("devs fix, QA closes; reopening needs a reason", async () => {
    const p = await makePage(orgId, projectId, { stage: "qa" });
    const bug = await reportDefect(qa, p.id, { title: "Typo", severity: "trivial" });
    await expect(updateDefectStatus(qa, bug.id, "closed")).rejects.toBeInstanceOf(ValidationError);
    await updateDefectStatus(dev, bug.id, "fixed");
    await expect(updateDefectStatus(dev, bug.id, "closed")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateDefectStatus(qa, bug.id, "reopened")).rejects.toBeInstanceOf(
      ValidationError,
    );
    await updateDefectStatus(qa, bug.id, "reopened", "Still there on mobile");
    await updateDefectStatus(dev, bug.id, "fixed");
    await updateDefectStatus(qa, bug.id, "closed");
    const statuses = await db
      .select({ action: auditEvent.action })
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, bug.id), eq(auditEvent.action, "defect.status")));
    expect(statuses).toHaveLength(4);
  });

  it("waiving a critical or major bug needs a PM", async () => {
    const p = await makePage(orgId, projectId, { stage: "qa" });
    const bug = await reportDefect(qa, p.id, { title: "Checkout broken", severity: "major" });
    await expect(updateDefectStatus(qa, bug.id, "wont_fix", "Out of scope")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await updateDefectStatus(pm, bug.id, "wont_fix", "Out of scope, agreed with client");
  });

  it("only QA or PM assign bugs", async () => {
    const p = await makePage(orgId, projectId, { stage: "qa" });
    const bug = await reportDefect(qa, p.id, { title: "Spacing", severity: "minor" });
    await expect(assignDefect(dev, bug.id, dev.userId)).rejects.toBeInstanceOf(ForbiddenError);
    await assignDefect(qa, bug.id, dev.userId);
    await assignDefect(pm, bug.id, null);
  });

  it("clients never see the bug sheet", async () => {
    await expect(listDefects(client, projectId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
