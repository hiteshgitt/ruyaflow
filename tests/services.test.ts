import { and, eq } from "drizzle-orm";
import { DEFAULT_QA_CHECKS } from "@/lib/checklists";
import { beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  approval,
  auditEvent,
  blocker,
  checklistItem,
  comment,
  gateException,
  page,
  projectMember,
} from "@/server/db/schema";
import { recordApproval } from "@/server/services/approvals";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { setProjectSeoOwner, updateChecklistItem } from "@/server/services/checklists";
import { decideException, requestException } from "@/server/services/exceptions";
import { transitionPage } from "@/server/services/gates";
import { setPageLink } from "@/server/services/links";
import { getPageDetail, listPages } from "@/server/services/pages";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

let orgId: string;
let pm: Ctx;
let pm2: Ctx;
let dev: Ctx;
let client: Ctx;
let ba: Ctx;
let designer: Ctx;
let qa: Ctx;
let projectId: string;

beforeAll(async () => {
  orgId = await makeOrg("svc");
  pm = await makeUser(orgId, "project_manager");
  pm2 = await makeUser(orgId, "project_manager");
  dev = await makeUser(orgId, "developer");
  client = await makeUser(orgId, "client_reviewer");
  ba = await makeUser(orgId, "business_analyst");
  designer = await makeUser(orgId, "designer");
  qa = await makeUser(orgId, "qa");
  projectId = (await makeProject(orgId, { baselineApproved: true })).id;
  await db.insert(projectMember).values([
    { organizationId: orgId, projectId, userId: dev.userId, role: "developer" },
    { organizationId: orgId, projectId, userId: client.userId, role: "client_reviewer" },
    { organizationId: orgId, projectId, userId: ba.userId, role: "business_analyst" },
    { organizationId: orgId, projectId, userId: designer.userId, role: "designer" },
    { organizationId: orgId, projectId, userId: qa.userId, role: "qa" },
  ]);
});

/** Gives a page the full QA checklist, every check at the same status. */
async function qaChecks(pageId: string, status: "passed" | "unrun" = "passed") {
  return db
    .insert(checklistItem)
    .values(
      DEFAULT_QA_CHECKS.map((label) => ({
        organizationId: orgId,
        pageId,
        kind: "qa" as const,
        label,
        mandatory: true,
        status,
      })),
    )
    .returning();
}

async function audits(pageId: string) {
  return db.select().from(auditEvent).where(eq(auditEvent.pageId, pageId));
}

describe("transitionPage", () => {
  it("returns failing criteria and leaves the stage alone when the gate fails", async () => {
    const p = await makePage(orgId, projectId);
    const r = await transitionPage(pm, p.id, "development");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.failing.map((c) => c.code).sort()).toEqual(["design_approved", "figma_link"]);
    const [after] = await db.select({ stage: page.stage }).from(page).where(eq(page.id, p.id));
    expect(after?.stage).toBe("design");
    expect(await audits(p.id)).toHaveLength(0);
  });

  it("advances once the BA approved the current Figma design, and audits it", async () => {
    const p = await makePage(orgId, projectId, { ownerId: dev.userId });
    await setPageLink(designer, p.id, "design", "https://figma.com/file/home");
    await recordApproval(ba, p.id, {
      scope: "design",
      decision: "approved",
      comment: "Client approved on a call",
    });
    const r = await transitionPage(pm, p.id, "development");
    expect(r).toMatchObject({ ok: true, from: "design", to: "development", excepted: [] });
    const ev = (await audits(p.id)).filter((e) => e.action === "stage.advance");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ actorId: pm.userId, actorType: "user" });
  });

  it("refuses to skip stages", async () => {
    const p = await makePage(orgId, projectId);
    await expect(transitionPage(pm, p.id, "qa")).rejects.toBeInstanceOf(ValidationError);
  });

  it("requires a reason for rework and audits it", async () => {
    const p = await makePage(orgId, projectId, { stage: "qa" });
    await expect(transitionPage(pm, p.id, "development")).rejects.toBeInstanceOf(ValidationError);
    const r = await transitionPage(pm, p.id, "development", { reason: "Layout regression" });
    expect(r.ok).toBe(true);
    expect((await audits(p.id))[0]).toMatchObject({
      action: "stage.rework",
      reason: "Layout regression",
    });
  });

  it("development → QA needs a staging link", async () => {
    const p = await makePage(orgId, projectId, { stage: "development" });
    const r = await transitionPage(dev, p.id, "qa");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failing.map((c) => c.code)).toEqual(["staging_link"]);
    await setPageLink(dev, p.id, "build", "https://staging.example.com/home");
    expect((await transitionPage(dev, p.id, "qa")).ok).toBe(true);
  });

  it("a mandatory blocker fails any forward gate", async () => {
    const p = await makePage(orgId, projectId, { stage: "development" });
    await setPageLink(dev, p.id, "build", "https://staging.example.com/x");
    await db
      .insert(blocker)
      .values({ organizationId: orgId, pageId: p.id, reason: "Copy missing" });
    const r = await transitionPage(pm, p.id, "qa");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failing.map((c) => c.code)).toContain("no_mandatory_blockers");
  });

  it("client reviewers cannot transition", async () => {
    const p = await makePage(orgId, projectId, { stage: "internal_review" });
    await expect(transitionPage(client, p.id, "done")).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("gate exceptions", () => {
  const request = {
    gate: "development" as const,
    scope: ["design_approved" as const],
    reason: "BA on leave",
    condition: "BA reviews on return",
  };

  it("validates scope, reason and expiry/condition", async () => {
    const p = await makePage(orgId, projectId);
    await expect(requestException(dev, p.id, { ...request, scope: [] })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(requestException(dev, p.id, { ...request, reason: " " })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      requestException(dev, p.id, { ...request, condition: null }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("requester cannot approve their own exception", async () => {
    const p = await makePage(orgId, projectId);
    const ex = await requestException(pm, p.id, request);
    await expect(decideException(pm, ex.id, "approved")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("developers cannot approve exceptions", async () => {
    const p = await makePage(orgId, projectId);
    const ex = await requestException(pm, p.id, request);
    await expect(decideException(dev, ex.id, "approved")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("an approved exception covers only its scoped criteria", async () => {
    const p = await makePage(orgId, projectId);
    const ex = await requestException(dev, p.id, request);

    // Requested but not approved: no effect.
    const before = await transitionPage(pm, p.id, "development");
    expect(before.ok).toBe(false);

    await decideException(pm2, ex.id, "approved");
    const partial = await transitionPage(pm, p.id, "development");
    expect(partial.ok).toBe(false);
    if (!partial.ok) expect(partial.failing.map((c) => c.code)).toEqual(["figma_link"]);

    await setPageLink(designer, p.id, "design", "https://figma.com/file/exception");
    const r = await transitionPage(pm, p.id, "development");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.excepted.map((c) => c.code)).toEqual(["design_approved"]);

    const actions = (await audits(p.id)).map((e) => e.action).sort();
    expect(actions).toEqual([
      "artifact.link",
      "exception.approve",
      "exception.request",
      "stage.advance",
    ]);
  });

  it("an expired exception does not cover", async () => {
    const p = await makePage(orgId, projectId);
    await setPageLink(designer, p.id, "design", "https://figma.com/file/expired");
    const ex = await requestException(dev, p.id, {
      ...request,
      condition: null,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await decideException(pm, ex.id, "approved");
    await db
      .update(gateException)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(gateException.id, ex.id));
    const r = await transitionPage(pm, p.id, "development");
    expect(r.ok).toBe(false);
  });
});

describe("version-bound approvals", () => {
  it("a new staging link invalidates the PM sign-off and resets QA checks", async () => {
    const p = await makePage(orgId, projectId, { stage: "internal_review" });

    await expect(
      recordApproval(pm, p.id, { scope: "internal", decision: "approved" }),
    ).rejects.toBeInstanceOf(ValidationError);

    await setPageLink(dev, p.id, "build", "https://staging.example.com/v1");
    const detail = await getPageDetail(pm, p.id);
    const v1 = detail.evidence?.buildVersionId;
    if (!v1) throw new Error("expected a build version");
    await db.insert(checklistItem).values({
      organizationId: orgId,
      pageId: p.id,
      kind: "qa",
      label: "Forms submit",
      status: "passed",
      artifactVersionId: v1,
    });
    const ok = await recordApproval(pm, p.id, { scope: "internal", decision: "approved" });
    expect(ok.artifactVersionId).toBe(v1);
    expect((await getPageDetail(pm, p.id)).measures.internalSignoff.state).toBe("approved");

    const { invalidatedApprovals } = await setPageLink(
      dev,
      p.id,
      "build",
      "https://staging.example.com/v2",
    );
    expect(invalidatedApprovals).toBe(1);

    const [ap] = await db.select().from(approval).where(eq(approval.id, ok.id));
    expect(ap?.invalidatedAt).not.toBeNull();
    const [check] = await db
      .select({ status: checklistItem.status })
      .from(checklistItem)
      .where(and(eq(checklistItem.pageId, p.id), eq(checklistItem.kind, "qa")));
    expect(check?.status).toBe("unrun");
    expect((await getPageDetail(pm, p.id)).measures.internalSignoff.state).toBe("stale");

    const auto = (await audits(p.id))
      .filter((e) => e.actorType === "automation")
      .map((e) => e.action);
    expect(auto.sort()).toEqual(["approval.invalidate", "qa.reset_for_new_build"]);

    // Done now fails on the stale sign-off.
    const r = await transitionPage(pm, p.id, "done");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failing.map((c) => c.code)).toContain("internal_approved");
  });

  it("a new Figma link sends the BA design approval back to review", async () => {
    const p = await makePage(orgId, projectId);
    await setPageLink(designer, p.id, "design", "https://figma.com/file/a");
    await recordApproval(ba, p.id, {
      scope: "design",
      decision: "approved",
      comment: "Client approved on a call",
    });
    expect((await getPageDetail(pm, p.id)).measures.designApproval.state).toBe("approved");
    const r = await setPageLink(designer, p.id, "design", "https://figma.com/file/b");
    expect(r).toEqual({ changed: true, invalidatedApprovals: 1 });
    expect((await getPageDetail(pm, p.id)).measures.designApproval.state).toBe("stale");
  });

  it("rejection requires a comment", async () => {
    const p = await makePage(orgId, projectId);
    await expect(
      recordApproval(ba, p.id, { scope: "design", decision: "changes_requested" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("only the right role signs off each step", async () => {
    const p = await makePage(orgId, projectId);
    await setPageLink(designer, p.id, "design", "https://figma.com/file/roles");
    await setPageLink(dev, p.id, "build", "https://staging.example.com/roles");
    await expect(
      recordApproval(dev, p.id, {
        scope: "design",
        decision: "approved",
        comment: "Client approved on a call",
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      recordApproval(ba, p.id, { scope: "qa", decision: "approved" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      recordApproval(qa, p.id, { scope: "internal", decision: "approved" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await qaChecks(p.id);
    await expect(
      recordApproval(qa, p.id, { scope: "qa", decision: "approved" }),
    ).resolves.toBeTruthy();
  });
});

describe("QA and SEO checklists", () => {
  it("only QA marks QA checks, and every change is audited", async () => {
    const p = await makePage(orgId, projectId, { stage: "qa" });
    const [item] = await qaChecks(p.id, "unrun");
    if (!item) throw new Error("no check");
    await expect(updateChecklistItem(dev, item.id, { status: "passed" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const row = await updateChecklistItem(qa, item.id, { status: "passed" });
    expect(row).toMatchObject({ status: "passed", checkedById: qa.userId });
    const ev = (await audits(p.id)).filter((e) => e.action === "checklist.qa.update");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ actorId: qa.userId });
  });

  it("needs a note for failed, excluded, skipped and unavailable checks", async () => {
    const p = await makePage(orgId, projectId, { stage: "qa" });
    const [item] = await qaChecks(p.id, "unrun");
    if (!item) throw new Error("no check");
    for (const status of ["failed", "excluded", "skipped", "unavailable"] as const) {
      await expect(updateChecklistItem(qa, item.id, { status, note: "  " })).rejects.toBeInstanceOf(
        ValidationError,
      );
    }
    await expect(
      updateChecklistItem(qa, item.id, { status: "unavailable", note: "No test device" }),
    ).resolves.toMatchObject({
      status: "unavailable",
      note: "No test device",
    });
  });

  it("blocks QA sign-off until every mandatory check is done", async () => {
    const p = await makePage(orgId, projectId, { stage: "qa" });
    await setPageLink(dev, p.id, "build", "https://staging.example.com/checks");
    await expect(
      recordApproval(qa, p.id, { scope: "qa", decision: "approved" }),
    ).rejects.toBeInstanceOf(ValidationError);
    const [first] = await qaChecks(p.id, "unrun");
    if (!first) throw new Error("no check");
    await expect(
      recordApproval(qa, p.id, { scope: "qa", decision: "approved" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await db.update(checklistItem).set({ status: "passed" }).where(eq(checklistItem.pageId, p.id));
    await updateChecklistItem(qa, first.id, { status: "excluded", note: "No forms on this page" });
    await expect(
      recordApproval(qa, p.id, { scope: "qa", decision: "approved" }),
    ).resolves.toBeTruthy();
  });

  it("rejects SEO details and SEO sign-off while SEO is not in scope", async () => {
    const seo = await makeUser(orgId, "seo");
    const other = (await makeProject(orgId, { baselineApproved: true })).id;
    await db
      .insert(projectMember)
      .values({ organizationId: orgId, projectId: other, userId: seo.userId, role: "seo" });
    const p = await makePage(orgId, other, { stage: "internal_review" });
    const [item] = await db
      .insert(checklistItem)
      .values({
        organizationId: orgId,
        pageId: p.id,
        kind: "seo",
        label: "Meta title",
        mandatory: true,
      })
      .returning();
    if (!item) throw new Error("no check");
    await expect(updateChecklistItem(seo, item.id, { status: "passed" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      recordApproval(seo, p.id, { scope: "seo", decision: "approved" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("bringing SEO into scope adds the details to every page once, and gates Done", async () => {
    const seo = await makeUser(orgId, "seo");
    const other = (await makeProject(orgId, { baselineApproved: true })).id;
    await db.insert(projectMember).values([
      { organizationId: orgId, projectId: other, userId: seo.userId, role: "seo" },
      { organizationId: orgId, projectId: other, userId: dev.userId, role: "developer" },
    ]);
    const p = await makePage(orgId, other, { stage: "internal_review" });
    await makePage(orgId, other);

    await expect(setProjectSeoOwner(dev, other, "our_team")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setProjectSeoOwner(pm, other, "our_team")).resolves.toEqual({
      changed: true,
      addedChecks: 18,
    });
    await expect(setProjectSeoOwner(pm, other, "our_team")).resolves.toEqual({
      changed: false,
      addedChecks: 0,
    });
    await setProjectSeoOwner(pm, other, "client_team");
    const seoRows = await db
      .select()
      .from(checklistItem)
      .where(and(eq(checklistItem.pageId, p.id), eq(checklistItem.kind, "seo")));
    expect(seoRows).toHaveLength(9);

    const r = await transitionPage(pm, p.id, "done");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.failing.map((c) => c.code)).toContain("seo_ready");

    const [first] = seoRows;
    if (!first) throw new Error("no check");
    await expect(
      updateChecklistItem(seo, first.id, { status: "passed", note: "Home | RuyaLab" }),
    ).resolves.toMatchObject({
      status: "passed",
    });
  });
});

describe("client visibility", () => {
  it("client reviewers see only finished pages, client comments and no internal evidence", async () => {
    const early = await makePage(orgId, projectId, { stage: "internal_review" });
    const review = await makePage(orgId, projectId, { stage: "done" });
    await db.insert(comment).values([
      { organizationId: orgId, pageId: review.id, authorId: pm.userId, body: "internal note" },
      {
        organizationId: orgId,
        pageId: review.id,
        authorId: pm.userId,
        body: "Please review",
        visibility: "client",
      },
    ]);

    const ids = (await listPages(client, projectId)).map((r) => r.id);
    expect(ids).toContain(review.id);
    expect(ids).not.toContain(early.id);
    await expect(getPageDetail(client, early.id)).rejects.toBeInstanceOf(NotFoundError);

    const d = await getPageDetail(client, review.id);
    expect(d.comments.map((c) => c.body)).toEqual(["Please review"]);
    expect(d.evidence).toBeNull();
    expect(d.activity).toEqual([]);
  });

  it("users without a project membership cannot read it", async () => {
    const outsider = await makeUser(orgId, "developer");
    await expect(listPages(outsider, projectId)).rejects.toBeInstanceOf(NotFoundError);
  });
});
