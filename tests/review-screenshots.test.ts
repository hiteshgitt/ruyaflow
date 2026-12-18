import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, projectMember } from "@/server/db/schema";
import {
  addReviewComment,
  addReviewScreenshot,
  decideClientReview,
  getClientReview,
  getPageClientReview,
  readReviewScreenshot,
  shareForClientReview,
} from "@/server/services/client-reviews";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { setPageLink } from "@/server/services/links";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

vi.mock("@/server/mailer", () => ({ sendMail: vi.fn(async () => {}) }));

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const png = (name = "shot.png") => new File([new Uint8Array(PNG)], name, { type: "image/png" });
const pdf = () =>
  new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])], "a.png", { type: "image/png" });

let orgId: string;
let pm: Ctx;
let ba: Ctx;
let client: Ctx;
let viewer: Ctx;

async function setup() {
  const p = await makeProject(orgId);
  for (const c of [ba, client, viewer])
    await db
      .insert(projectMember)
      .values({ organizationId: orgId, projectId: p.id, userId: c.userId, role: c.role });
  const pg = await makePage(orgId, p.id, { stage: "internal_review" });
  await setPageLink(pm, pg.id, "build", "https://staging.example.com/x");
  const r = await shareForClientReview(ba, pg.id);
  return { projectId: p.id, pageId: pg.id, reviewId: r.id };
}

beforeAll(async () => {
  orgId = await makeOrg("review-shots");
  pm = await makeUser(orgId, "project_manager");
  ba = await makeUser(orgId, "business_analyst");
  client = await makeUser(orgId, "client_reviewer");
  viewer = await makeUser(orgId, "viewer");
});

describe("review screenshots and pins", () => {
  it("the client uploads a screenshot, pins a comment, and both sides see it", async () => {
    const { pageId, reviewId } = await setup();
    const shot = await addReviewScreenshot(client, reviewId, png(), " Desktop hero ");
    await addReviewComment(client, reviewId, {
      body: "Make this button bigger",
      pin: { screenshotId: shot.id, x: 0.25, y: 0.1 },
    });
    await addReviewComment(client, reviewId, { body: "General note" });

    const seen = await getClientReview(client, reviewId);
    expect(seen.screenshots).toHaveLength(1);
    expect(seen.screenshots[0]).toMatchObject({
      caption: "Desktop hero",
      buildVersion: 1,
      src: `/api/review-screenshots/${shot.id}`,
    });
    expect(seen.comments.map((c) => c.pin)).toEqual([
      { screenshotId: shot.id, x: 0.25, y: 0.1 },
      null,
    ]);
    expect(seen.can.addScreenshot).toBe(true);

    const team = await getPageClientReview(ba, pageId);
    expect(team.screenshots.map((s) => s.id)).toEqual([shot.id]);
    const file = await readReviewScreenshot(client, shot.id);
    expect(file.contentType).toBe("image/png");
    expect(file.bytes.byteLength).toBe(PNG.length);

    const [audit] = await db
      .select()
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.organizationId, orgId),
          eq(auditEvent.action, "client_review.screenshot"),
        ),
      );
    expect(audit?.entityId).toBe(reviewId);
  });

  it("refuses non-images, bad pins, viewers and closed reviews", async () => {
    const { reviewId } = await setup();
    await expect(addReviewScreenshot(client, reviewId, pdf())).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(addReviewScreenshot(viewer, reviewId, png())).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const shot = await addReviewScreenshot(ba, reviewId, png());
    await expect(
      addReviewComment(client, reviewId, {
        body: "x",
        pin: { screenshotId: shot.id, x: 1.5, y: 0.2 },
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    // A screenshot from another page can't carry this page's pin.
    const other = await setup();
    const elsewhere = await addReviewScreenshot(client, other.reviewId, png());
    await expect(
      addReviewComment(client, reviewId, {
        body: "x",
        pin: { screenshotId: elsewhere.id, x: 0.5, y: 0.5 },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    await decideClientReview(client, reviewId, "approved");
    await expect(addReviewScreenshot(client, reviewId, png())).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect((await getClientReview(client, reviewId)).can.addScreenshot).toBe(false);
  });

  it("is tenant and project scoped", async () => {
    const { reviewId } = await setup();
    const shot = await addReviewScreenshot(client, reviewId, png());
    const otherOrg = await makeOrg("review-shots-other");
    const outsider = await makeUser(otherOrg, "org_admin");
    await expect(readReviewScreenshot(outsider, shot.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(addReviewScreenshot(outsider, reviewId, png())).rejects.toBeInstanceOf(
      NotFoundError,
    );
    // A client of a different project in the same org can't fetch it either.
    const stranger = await makeUser(orgId, "client_reviewer");
    await expect(readReviewScreenshot(stranger, shot.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
