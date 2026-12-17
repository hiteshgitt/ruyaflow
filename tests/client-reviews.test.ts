import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  approval,
  auditEvent,
  changeRequest,
  clientReview,
  notification,
  projectMember,
} from "@/server/db/schema";
import { listChangeRequests } from "@/server/services/change-requests";
import {
  addReviewComment,
  decideClientReview,
  getClientReview,
  getPageClientReview,
  listMyReviews,
  logFeedbackAsChangeRequest,
  shareForClientReview,
  withdrawClientReview,
} from "@/server/services/client-reviews";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { setPageLink } from "@/server/services/links";
import { getPageDetail } from "@/server/services/pages";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

vi.mock("@/server/mailer", () => ({ sendMail: vi.fn(async () => {}) }));

let orgId: string;
let pm: Ctx;
let ba: Ctx;
let dev: Ctx;
let client: Ctx;
let otherClient: Ctx;

async function join(ctx: Ctx, projectId: string) {
  await db
    .insert(projectMember)
    .values({ organizationId: orgId, projectId, userId: ctx.userId, role: ctx.role });
}

async function setup({ withClient = true } = {}) {
  const p = await makeProject(orgId);
  await join(ba, p.id);
  await join(dev, p.id);
  if (withClient) await join(client, p.id);
  const pg = await makePage(orgId, p.id, { stage: "internal_review", name: "Pricing" });
  await setPageLink(pm, pg.id, "build", "https://staging.example.com/pricing");
  return { projectId: p.id, pageId: pg.id };
}

beforeAll(async () => {
  orgId = await makeOrg("client-reviews");
  pm = await makeUser(orgId, "project_manager");
  ba = await makeUser(orgId, "business_analyst");
  dev = await makeUser(orgId, "developer");
  client = await makeUser(orgId, "client_reviewer");
  otherClient = await makeUser(orgId, "client_reviewer");
});

describe("client review", () => {
  it("BA shares the current build; the client is notified and sees it in their inbox", async () => {
    const { pageId, projectId } = await setup();
    await expect(shareForClientReview(dev, pageId)).rejects.toBeInstanceOf(ForbiddenError);
    const r = await shareForClientReview(ba, pageId, "Please check the pricing table");
    expect(r).toMatchObject({ status: "open", buildVersion: 1 });

    const notice = await db.query.notification.findFirst({
      where: and(eq(notification.userId, client.userId), eq(notification.href, `/review/${r.id}`)),
    });
    expect(notice?.kind).toBe("client_review.assigned");
    const inbox = await listMyReviews(client);
    expect(inbox.find((x) => x.id === r.id)).toMatchObject({ status: "open", pageName: "Pricing" });
    // Not a member of the project: nothing to see.
    expect((await listMyReviews(otherClient)).find((x) => x.id === r.id)).toBeUndefined();
    await expect(getClientReview(otherClient, r.id)).rejects.toBeInstanceOf(NotFoundError);
    // Clients still can't open the internal page panel of a page that isn't done.
    await expect(getPageDetail(client, pageId)).rejects.toBeInstanceOf(NotFoundError);
    expect(projectId).toBeTruthy();
  });

  it("needs a staging link and a client on the project", async () => {
    const p = await makeProject(orgId);
    const bare = await makePage(orgId, p.id);
    await expect(shareForClientReview(pm, bare.id)).rejects.toThrow(/staging link/);
    const { pageId } = await setup({ withClient: false });
    await expect(shareForClientReview(pm, pageId)).rejects.toThrow(/Client reviewer/);
  });

  it("client approval is bound to the shared build version and audited", async () => {
    const { pageId } = await setup();
    const r = await shareForClientReview(pm, pageId);
    await expect(decideClientReview(dev, r.id, "approved")).rejects.toBeInstanceOf(ForbiddenError);
    await decideClientReview(client, r.id, "approved");
    const ap = await db.query.approval.findFirst({
      where: and(eq(approval.pageId, pageId), eq(approval.scope, "client")),
    });
    expect(ap).toMatchObject({ decision: "approved", reviewerId: client.userId });
    expect(ap?.artifactVersionId).toBe(r.artifactVersionId);
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, ap?.id ?? ""), eq(auditEvent.action, "approval.record")),
    });
    expect(audit?.actorId).toBe(client.userId);
    await expect(decideClientReview(client, r.id, "approved")).rejects.toThrow(/already closed/);
    const pmNotice = await db.query.notification.findFirst({
      where: and(
        eq(notification.userId, pm.userId),
        eq(notification.kind, "client_review.approved"),
      ),
    });
    expect(pmNotice).toBeTruthy();
  });

  it("a new build supersedes the open review; the old one can't be approved", async () => {
    const { pageId } = await setup();
    const r = await shareForClientReview(pm, pageId);
    await setPageLink(pm, pageId, "build", "https://staging.example.com/pricing-v2");
    const stored = await db.query.clientReview.findFirst({ where: eq(clientReview.id, r.id) });
    expect(stored?.status).toBe("superseded");
    await expect(decideClientReview(client, r.id, "approved")).rejects.toThrow(/newer version/);
    const panel = await getPageClientReview(pm, pageId);
    expect(panel.latest?.status).toBe("superseded");
    expect(panel.buildVersion).toBe(2);
    // Re-sharing creates a fresh review of v2.
    const again = await shareForClientReview(pm, pageId);
    expect(again.buildVersion).toBe(2);
  });

  it("asking for changes needs feedback, which lands in the client-visible thread", async () => {
    const { pageId, projectId } = await setup();
    const r = await shareForClientReview(pm, pageId);
    await expect(decideClientReview(client, r.id, "changes_requested", " ")).rejects.toBeInstanceOf(
      ValidationError,
    );
    await decideClientReview(
      client,
      r.id,
      "changes_requested",
      "Add an annual pricing toggle",
      "Pricing table",
    );
    await addReviewComment(pm, r.id, { body: "Thanks — we'll estimate this today." });

    const seen = await getClientReview(client, r.id);
    expect(seen.status).toBe("changes_requested");
    expect(seen.can.decide).toBe(false);
    expect(seen.comments.map((c) => [c.body, c.fromClient, c.section])).toEqual([
      ["Add an annual pricing toggle", true, "Pricing table"],
      ["Thanks — we'll estimate this today.", false, null],
    ]);

    // The team logs the client's ask as a change request, once.
    const feedback = seen.comments[0];
    if (!feedback) throw new Error("no feedback");
    await expect(
      logFeedbackAsChangeRequest(dev, feedback.id, { type: "development", title: "Annual toggle" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const cr = await logFeedbackAsChangeRequest(ba, feedback.id, {
      type: "development",
      title: "Annual pricing toggle",
    });
    expect(cr).toMatchObject({ source: "client", status: "open" });
    expect(cr.description).toMatch(/^Where: Pricing table/);
    await expect(
      logFeedbackAsChangeRequest(ba, feedback.id, { type: "development", title: "Again" }),
    ).rejects.toThrow(/Already logged/);
    const list = await listChangeRequests(pm, projectId);
    expect(list.rows[0]?.pages.map((p) => p.id)).toEqual([pageId]);
    const panel = await getPageClientReview(pm, pageId);
    expect(panel.comments[0]?.changeRequest?.key).toBe(cr.key);
    const stored = await db.query.changeRequest.findFirst({ where: eq(changeRequest.id, cr.id) });
    expect(stored?.requestedByName).toMatch(/client review/);
  });

  it("can be withdrawn by the team, after which the client can't decide", async () => {
    const { pageId } = await setup();
    const r = await shareForClientReview(pm, pageId);
    await expect(withdrawClientReview(client, r.id)).rejects.toBeInstanceOf(ForbiddenError);
    await withdrawClientReview(ba, r.id);
    await expect(decideClientReview(client, r.id, "approved")).rejects.toThrow(/closed/);
  });

  it("only one open review per page, even when shared twice", async () => {
    const { pageId } = await setup();
    const a = await shareForClientReview(pm, pageId);
    const b = await shareForClientReview(pm, pageId);
    const open = await db.query.clientReview.findMany({
      where: and(eq(clientReview.pageId, pageId), eq(clientReview.status, "open")),
    });
    expect(open.map((x) => x.id)).toEqual([b.id]);
    expect(a.id).not.toBe(b.id);
  });

  it("is invisible across organizations", async () => {
    const { pageId } = await setup();
    const r = await shareForClientReview(pm, pageId);
    const other = await makeOrg("cr-outside");
    const outsider = await makeUser(other, "org_admin");
    await expect(getClientReview(outsider, r.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(decideClientReview(outsider, r.id, "approved")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(addReviewComment(outsider, r.id, { body: "hi" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(shareForClientReview(outsider, pageId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getPageClientReview(outsider, pageId)).rejects.toBeInstanceOf(NotFoundError);
    expect(await listMyReviews(outsider)).toEqual([]);
  });
});
