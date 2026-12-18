import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { type Ctx, ForbiddenError, assertCan, can, isInternal } from "@/server/auth/permissions";
import { type Tx, db } from "@/server/db";
import {
  approval,
  artifact,
  artifactVersion,
  changeRequest,
  clientReview,
  comment,
  page,
  project,
  projectMember,
  reviewScreenshot,
  user,
} from "@/server/db/schema";
import type { ChangeRequestType, ClientReviewStatus, Role } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { insertChangeRequest } from "./change-requests";
import { NotFoundError, ValidationError } from "./errors";
import { notify } from "./notifications";
import { MAX_ATTACHMENT_BYTES, cleanFileName, sniffAttachmentType } from "@/lib/uploads";
import { readStoredFile, saveFile } from "@/server/storage";

const MAX_BODY = 4000;

const clean = (v: string | null | undefined, max: number, label: string) => {
  const t = v?.trim() || null;
  if (t && t.length > max)
    throw new ValidationError(`${label} is too long (max ${max} characters)`);
  return t;
};

async function currentBuild(tx: Tx | typeof db, organizationId: string, pageId: string) {
  const [row] = await tx
    .select({ id: artifactVersion.id, url: artifactVersion.url, version: artifactVersion.version })
    .from(artifact)
    .innerJoin(artifactVersion, eq(artifactVersion.id, artifact.currentVersionId))
    .where(
      and(
        eq(artifact.organizationId, organizationId),
        eq(artifact.pageId, pageId),
        eq(artifact.kind, "build"),
      ),
    );
  return row?.url ? { id: row.id, url: row.url, version: row.version } : null;
}

async function clientReviewers(tx: Tx, organizationId: string, projectId: string) {
  const rows = await tx
    .select({ userId: projectMember.userId })
    .from(projectMember)
    .where(
      and(
        eq(projectMember.organizationId, organizationId),
        eq(projectMember.projectId, projectId),
        eq(projectMember.role, "client_reviewer"),
      ),
    );
  return rows.map((r) => r.userId);
}

/** Lock a review in the caller's org and resolve the caller's project role. */
async function lockReview(tx: Tx, ctx: Ctx, reviewId: string) {
  const [r] = await tx
    .select()
    .from(clientReview)
    .where(and(eq(clientReview.id, reviewId), eq(clientReview.organizationId, ctx.organizationId)))
    .for("update");
  if (!r) throw new NotFoundError("Review");
  const scoped = await projectCtx(ctx, r.projectId);
  return { r, scoped };
}

/**
 * Share the page's current staging build with the client. Any open review of an older share is
 * superseded, so there is only ever one thing for the client to look at.
 */
export async function shareForClientReview(ctx: Ctx, pageId: string, message?: string | null) {
  const note = clean(message, 2000, "Message");
  return db.transaction(async (tx) => {
    const p = await tx.query.page.findFirst({
      columns: { id: true, projectId: true, key: true, name: true },
      where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
    });
    if (!p) throw new NotFoundError("Page");
    const scoped = await projectCtx(ctx, p.projectId);
    assertCan(scoped, "client:share");
    const build = await currentBuild(tx, ctx.organizationId, pageId);
    if (!build) throw new ValidationError("Add the staging link before sharing with the client");
    const reviewers = await clientReviewers(tx, ctx.organizationId, p.projectId);
    if (reviewers.length === 0)
      throw new ValidationError(
        "Nobody from the client is on this project yet — add them in Plan & team as Client reviewer",
      );

    await tx
      .update(clientReview)
      .set({ status: "superseded", updatedAt: new Date() })
      .where(
        and(
          eq(clientReview.organizationId, ctx.organizationId),
          eq(clientReview.pageId, pageId),
          eq(clientReview.status, "open"),
        ),
      );
    const [r] = await tx
      .insert(clientReview)
      .values({
        organizationId: ctx.organizationId,
        projectId: p.projectId,
        pageId,
        artifactVersionId: build.id,
        url: build.url,
        buildVersion: build.version,
        message: note,
        sharedById: ctx.userId,
      })
      .returning();
    if (!r) throw new Error("Insert failed");
    await recordAudit(tx, scoped, {
      entity: "client_review",
      entityId: r.id,
      action: "client_review.share",
      projectId: p.projectId,
      pageId,
      after: { url: build.url, buildVersion: build.version, message: note },
    });
    await notify(tx, ctx, reviewers, {
      kind: "client_review.assigned",
      title: `Ready for your review: ${p.name}`,
      body: note,
      href: `/review/${r.id}`,
    });
    return r;
  });
}

export async function withdrawClientReview(ctx: Ctx, reviewId: string) {
  return db.transaction(async (tx) => {
    const { r, scoped } = await lockReview(tx, ctx, reviewId);
    assertCan(scoped, "client:share");
    if (r.status !== "open") throw new ValidationError("Only an open review can be withdrawn");
    await tx
      .update(clientReview)
      .set({ status: "withdrawn", updatedAt: new Date() })
      .where(eq(clientReview.id, r.id));
    await recordAudit(tx, scoped, {
      entity: "client_review",
      entityId: r.id,
      action: "client_review.withdraw",
      projectId: r.projectId,
      pageId: r.pageId,
      before: { status: r.status },
      after: { status: "withdrawn" },
    });
  });
}

/**
 * Called from invalidateForNewVersion when a new staging build is recorded: an open review of
 * the old build can no longer be approved. Audited as automation.
 */
export async function supersedeOpenReviews(
  tx: Tx,
  organizationId: string,
  p: { pageId: string; projectId: string },
  newVersionId: string,
) {
  const rows = await tx
    .update(clientReview)
    .set({ status: "superseded", updatedAt: new Date() })
    .where(
      and(
        eq(clientReview.organizationId, organizationId),
        eq(clientReview.pageId, p.pageId),
        eq(clientReview.status, "open"),
      ),
    )
    .returning({ id: clientReview.id });
  for (const row of rows)
    await recordAudit(
      tx,
      { organizationId, userId: null },
      {
        actorType: "automation",
        entity: "client_review",
        entityId: row.id,
        action: "client_review.supersede",
        projectId: p.projectId,
        pageId: p.pageId,
        after: { status: "superseded", newVersionId },
        reason: "New staging build recorded",
      },
    );
}

/**
 * The client approves the build they saw, or asks for changes (feedback required). The
 * approval is bound to the shared build version and refused if a newer build replaced it.
 */
export async function decideClientReview(
  ctx: Ctx,
  reviewId: string,
  decision: "approved" | "changes_requested",
  feedback?: string | null,
  section?: string | null,
) {
  const body = clean(feedback, MAX_BODY, "Feedback");
  const where = clean(section, 200, "Section");
  if (decision === "changes_requested" && !body)
    throw new ValidationError("Tell the team what should change");
  return db.transaction(async (tx) => {
    const { r, scoped } = await lockReview(tx, ctx, reviewId);
    assertCan(scoped, "approval:client");
    if (r.status !== "open")
      throw new ValidationError(
        r.status === "superseded"
          ? "A newer version replaced this one — open the latest review"
          : "This review is already closed",
      );
    const build = await currentBuild(tx, ctx.organizationId, r.pageId);
    if (build?.id !== r.artifactVersionId)
      throw new ValidationError("A newer version replaced this one — open the latest review");

    const now = new Date();
    const [ap] = await tx
      .insert(approval)
      .values({
        organizationId: ctx.organizationId,
        pageId: r.pageId,
        scope: "client",
        decision,
        artifactVersionId: r.artifactVersionId,
        reviewerId: ctx.userId,
        comment: body,
      })
      .returning({ id: approval.id });
    if (!ap) throw new Error("Insert failed");
    if (body)
      await tx.insert(comment).values({
        organizationId: ctx.organizationId,
        pageId: r.pageId,
        authorId: ctx.userId,
        body,
        visibility: "client",
        clientReviewId: r.id,
        section: where,
      });
    await tx
      .update(clientReview)
      .set({
        status: decision,
        decidedById: ctx.userId,
        decidedAt: now,
        approvalId: ap.id,
        updatedAt: now,
      })
      .where(eq(clientReview.id, r.id));
    await recordAudit(tx, scoped, {
      entity: "approval",
      entityId: ap.id,
      action: "approval.record",
      projectId: r.projectId,
      pageId: r.pageId,
      after: { scope: "client", decision, buildVersion: r.buildVersion, reviewId: r.id },
      reason: body,
    });
    const p = await tx.query.page.findFirst({
      columns: { key: true, name: true },
      where: eq(page.id, r.pageId),
    });
    await notify(tx, ctx, [r.sharedById], {
      kind: `client_review.${decision}`,
      title:
        decision === "approved"
          ? `Client approved ${p?.key ?? "a page"} (build v${r.buildVersion})`
          : `Client asked for changes on ${p?.key ?? "a page"}`,
      body,
      href: `/projects/${r.projectId}?page=${r.pageId}`,
    });
  });
}

/** A comment in the review thread, from the client or the team. Always client-visible. */
export async function addReviewComment(
  ctx: Ctx,
  reviewId: string,
  input: {
    body: string;
    section?: string | null;
    /** A spot on one of the page's review screenshots, as fractions of its width and height. */
    pin?: { screenshotId: string; x: number; y: number } | null;
  },
) {
  const body = clean(input.body, MAX_BODY, "Comment");
  if (!body) throw new ValidationError("Write a comment");
  const where = clean(input.section, 200, "Section");
  const pin = input.pin ?? null;
  if (pin && ![pin.x, pin.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
    throw new ValidationError("The pin must be on the screenshot");
  return db.transaction(async (tx) => {
    const { r, scoped } = await lockReview(tx, ctx, reviewId);
    assertCan(scoped, "comment:client");
    if (pin) {
      const [shot] = await tx
        .select({ id: reviewScreenshot.id })
        .from(reviewScreenshot)
        .where(
          and(
            eq(reviewScreenshot.id, pin.screenshotId),
            eq(reviewScreenshot.organizationId, ctx.organizationId),
            eq(reviewScreenshot.pageId, r.pageId),
          ),
        );
      if (!shot) throw new NotFoundError("Screenshot");
    }
    const [c] = await tx
      .insert(comment)
      .values({
        organizationId: ctx.organizationId,
        pageId: r.pageId,
        authorId: ctx.userId,
        body,
        visibility: "client",
        clientReviewId: r.id,
        section: where,
        screenshotId: pin?.screenshotId ?? null,
        pinX: pin?.x ?? null,
        pinY: pin?.y ?? null,
      })
      .returning({ id: comment.id });
    if (!c) throw new Error("Insert failed");
    const fromClient = !isInternal(scoped);
    const recipients = fromClient
      ? [r.sharedById]
      : await clientReviewers(tx, ctx.organizationId, r.projectId);
    await notify(tx, ctx, recipients, {
      kind: "client_review.comment",
      title: fromClient ? "New client comment" : "The team replied to your review",
      body: body.slice(0, 200),
      href: fromClient ? `/projects/${r.projectId}?page=${r.pageId}` : `/review/${r.id}`,
    });
    return c;
  });
}

/** Turn client feedback into a change request (source: client), linked both ways. */
export async function logFeedbackAsChangeRequest(
  ctx: Ctx,
  commentId: string,
  input: { type: ChangeRequestType; title: string },
) {
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select({
        id: comment.id,
        pageId: comment.pageId,
        body: comment.body,
        section: comment.section,
        visibility: comment.visibility,
        changeRequestId: comment.changeRequestId,
        projectId: page.projectId,
        authorName: user.name,
      })
      .from(comment)
      .innerJoin(page, eq(page.id, comment.pageId))
      .innerJoin(user, eq(user.id, comment.authorId))
      .where(and(eq(comment.id, commentId), eq(comment.organizationId, ctx.organizationId)))
      .for("update", { of: comment });
    if (!c) throw new NotFoundError("Comment");
    const scoped = await projectCtx(ctx, c.projectId);
    assertCan(scoped, "change:write");
    if (c.visibility !== "client") throw new ValidationError("Only client feedback can be logged");
    if (c.changeRequestId) throw new ValidationError("Already logged as a change request");
    const cr = await insertChangeRequest(tx, scoped, c.projectId, {
      title: input.title,
      type: input.type,
      source: "client",
      requestedByName: `${c.authorName} (client review)`,
      description: c.section ? `Where: ${c.section}\n\n${c.body}` : c.body,
      pageIds: [c.pageId],
    });
    await tx.update(comment).set({ changeRequestId: cr.id }).where(eq(comment.id, c.id));
    return cr;
  });
}

type ThreadComment = {
  id: string;
  body: string;
  section: string | null;
  createdAt: Date;
  author: string;
  authorRole: Role | null;
  fromClient: boolean;
  changeRequest: { id: string; key: string } | null;
  pin: { screenshotId: string; x: number; y: number } | null;
};

async function thread(organizationId: string, pageId: string): Promise<ThreadComment[]> {
  const rows = await db
    .select({
      id: comment.id,
      body: comment.body,
      section: comment.section,
      createdAt: comment.createdAt,
      author: user.name,
      authorId: comment.authorId,
      projectId: page.projectId,
      crId: changeRequest.id,
      crKey: changeRequest.key,
      screenshotId: comment.screenshotId,
      pinX: comment.pinX,
      pinY: comment.pinY,
    })
    .from(comment)
    .innerJoin(user, eq(user.id, comment.authorId))
    .innerJoin(page, eq(page.id, comment.pageId))
    .leftJoin(changeRequest, eq(changeRequest.id, comment.changeRequestId))
    .where(
      and(
        eq(comment.organizationId, organizationId),
        eq(comment.pageId, pageId),
        eq(comment.visibility, "client"),
      ),
    )
    .orderBy(asc(comment.createdAt));
  const projectId = rows[0]?.projectId;
  const roles = projectId
    ? await db
        .select({ userId: projectMember.userId, role: projectMember.role })
        .from(projectMember)
        .where(
          and(
            eq(projectMember.organizationId, organizationId),
            eq(projectMember.projectId, projectId),
            inArray(
              projectMember.userId,
              rows.map((r) => r.authorId),
            ),
          ),
        )
    : [];
  const roleOf = new Map(roles.map((r) => [r.userId, r.role as Role]));
  return rows.map((r) => ({
    id: r.id,
    body: r.body,
    section: r.section,
    createdAt: r.createdAt,
    author: r.author,
    authorRole: roleOf.get(r.authorId) ?? null,
    fromClient: roleOf.get(r.authorId) === "client_reviewer",
    changeRequest: r.crId && r.crKey ? { id: r.crId, key: r.crKey } : null,
    pin:
      r.screenshotId && r.pinX !== null && r.pinY !== null
        ? { screenshotId: r.screenshotId, x: r.pinX, y: r.pinY }
        : null,
  }));
}

function reviewView(r: typeof clientReview.$inferSelect, currentVersionId: string | null) {
  const status: ClientReviewStatus =
    r.status === "open" && currentVersionId !== r.artifactVersionId ? "superseded" : r.status;
  return {
    id: r.id,
    status,
    url: r.url,
    buildVersion: r.buildVersion,
    message: r.message,
    sharedAt: r.createdAt,
    decidedAt: r.decidedAt,
  };
}

/** The client's inbox: reviews on every project they belong to, open ones first. */
export async function listMyReviews(ctx: Ctx) {
  const memberships = await db
    .select({ projectId: projectMember.projectId })
    .from(projectMember)
    .where(
      and(
        eq(projectMember.organizationId, ctx.organizationId),
        eq(projectMember.userId, ctx.userId),
      ),
    );
  const projectIds = memberships.map((m) => m.projectId);
  if (projectIds.length === 0) return [];
  const rows = await db
    .select({
      r: clientReview,
      pageKey: page.key,
      pageName: page.name,
      projectName: project.name,
      currentVersionId: artifact.currentVersionId,
    })
    .from(clientReview)
    .innerJoin(page, eq(page.id, clientReview.pageId))
    .innerJoin(project, eq(project.id, clientReview.projectId))
    .leftJoin(artifact, and(eq(artifact.pageId, clientReview.pageId), eq(artifact.kind, "build")))
    .where(
      and(
        eq(clientReview.organizationId, ctx.organizationId),
        inArray(clientReview.projectId, projectIds),
        inArray(clientReview.status, ["open", "approved", "changes_requested"]),
      ),
    )
    .orderBy(desc(clientReview.createdAt))
    .limit(200);
  return rows
    .map((x) => ({
      ...reviewView(x.r, x.currentVersionId),
      pageKey: x.pageKey,
      pageName: x.pageName,
      projectName: x.projectName,
    }))
    .filter((x) => x.status !== "superseded")
    .sort((a, b) => Number(b.status === "open") - Number(a.status === "open"));
}
export type MyReview = Awaited<ReturnType<typeof listMyReviews>>[number];

/** One review with its feedback thread, for the client screen (or the team, read-only). */
export async function getClientReview(ctx: Ctx, reviewId: string) {
  const r = await db.query.clientReview.findFirst({
    where: and(eq(clientReview.id, reviewId), eq(clientReview.organizationId, ctx.organizationId)),
  });
  if (!r) throw new NotFoundError("Review");
  const scoped = await projectCtx(ctx, r.projectId);
  const [p, proj, build, comments] = await Promise.all([
    db.query.page.findFirst({
      columns: { key: true, name: true, path: true },
      where: eq(page.id, r.pageId),
    }),
    db.query.project.findFirst({ columns: { name: true }, where: eq(project.id, r.projectId) }),
    currentBuild(db, ctx.organizationId, r.pageId),
    thread(ctx.organizationId, r.pageId),
  ]);
  const shots = await screenshots(ctx.organizationId, r.pageId);
  const view = reviewView(r, build?.id ?? null);
  return {
    ...view,
    projectId: r.projectId,
    pageId: r.pageId,
    pageKey: p?.key ?? "",
    pageName: p?.name ?? "",
    projectName: proj?.name ?? "",
    comments,
    screenshots: shots,
    can: {
      decide: view.status === "open" && can(scoped, "approval:client"),
      comment: can(scoped, "comment:client"),
      addScreenshot: view.status === "open" && can(scoped, "comment:client"),
    },
  };
}
export type ClientReviewDetail = Awaited<ReturnType<typeof getClientReview>>;

/** For the page panel: the latest review and the client thread. Internal team only. */
export async function getPageClientReview(ctx: Ctx, pageId: string) {
  const p = await db.query.page.findFirst({
    columns: { id: true, projectId: true },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, p.projectId);
  if (!isInternal(scoped)) throw new ForbiddenError("comment:internal");
  const [latest, build, comments, reviewers] = await Promise.all([
    db.query.clientReview.findFirst({
      where: and(
        eq(clientReview.organizationId, ctx.organizationId),
        eq(clientReview.pageId, pageId),
      ),
      orderBy: (t, { desc }) => desc(t.createdAt),
    }),
    currentBuild(db, ctx.organizationId, pageId),
    thread(ctx.organizationId, pageId),
    db
      .select({ id: projectMember.userId })
      .from(projectMember)
      .where(
        and(
          eq(projectMember.organizationId, ctx.organizationId),
          eq(projectMember.projectId, p.projectId),
          eq(projectMember.role, "client_reviewer"),
        ),
      ),
  ]);
  return {
    latest: latest ? reviewView(latest, build?.id ?? null) : null,
    hasBuild: !!build,
    buildVersion: build?.version ?? null,
    hasClientReviewers: reviewers.length > 0,
    comments,
    screenshots: await screenshots(ctx.organizationId, pageId),
    can: {
      share: can(scoped, "client:share"),
      reply: can(scoped, "comment:client"),
      addScreenshot:
        !!latest &&
        reviewView(latest, build?.id ?? null).status === "open" &&
        can(scoped, "comment:client"),
      logChange: can(scoped, "change:write"),
    },
  };
}
export type PageClientReview = Awaited<ReturnType<typeof getPageClientReview>>;

const MAX_SCREENSHOTS_PER_REVIEW = 20;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** Screenshots of a page's shared builds, newest first, with the build version each shows. */
async function screenshots(organizationId: string, pageId: string) {
  const rows = await db
    .select({
      id: reviewScreenshot.id,
      caption: reviewScreenshot.caption,
      reviewId: reviewScreenshot.clientReviewId,
      buildVersion: clientReview.buildVersion,
      uploadedBy: user.name,
      createdAt: reviewScreenshot.createdAt,
    })
    .from(reviewScreenshot)
    .innerJoin(clientReview, eq(clientReview.id, reviewScreenshot.clientReviewId))
    .leftJoin(user, eq(user.id, reviewScreenshot.uploadedById))
    .where(
      and(eq(reviewScreenshot.organizationId, organizationId), eq(reviewScreenshot.pageId, pageId)),
    )
    .orderBy(desc(reviewScreenshot.createdAt));
  return rows.map((r) => ({ ...r, src: `/api/review-screenshots/${r.id}` }));
}
export type ReviewScreenshot = Awaited<ReturnType<typeof screenshots>>[number];

/**
 * Add a screenshot of the shared build to an open review, so feedback can be pinned to it.
 * The client or the team (anyone who can comment). Images only, checked by content.
 */
export async function addReviewScreenshot(
  ctx: Ctx,
  reviewId: string,
  file: File,
  caption?: string | null,
) {
  const text = clean(caption, 200, "Caption");
  const name = cleanFileName(file.name);
  if (file.size === 0) throw new ValidationError(`${name} is empty`);
  if (file.size > MAX_ATTACHMENT_BYTES) throw new ValidationError(`${name} is larger than 10 MB`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffAttachmentType(bytes);
  if (!type || !IMAGE_TYPES.has(type))
    throw new ValidationError(`${name} isn't a PNG, JPG, WebP or GIF image`);

  // Check access before writing anything to disk.
  await db.transaction(async (tx) => {
    const { r, scoped } = await lockReview(tx, ctx, reviewId);
    assertCan(scoped, "comment:client");
    if (r.status !== "open") throw new ValidationError("This review is closed");
  });
  const path = await saveFile(ctx.organizationId, bytes);

  return db.transaction(async (tx) => {
    const { r, scoped } = await lockReview(tx, ctx, reviewId);
    if (r.status !== "open") throw new ValidationError("This review is closed");
    const existing = await tx
      .select({ id: reviewScreenshot.id })
      .from(reviewScreenshot)
      .where(
        and(
          eq(reviewScreenshot.organizationId, ctx.organizationId),
          eq(reviewScreenshot.clientReviewId, r.id),
        ),
      );
    if (existing.length >= MAX_SCREENSHOTS_PER_REVIEW)
      throw new ValidationError(
        `A review can have at most ${MAX_SCREENSHOTS_PER_REVIEW} screenshots`,
      );
    const [row] = await tx
      .insert(reviewScreenshot)
      .values({
        organizationId: ctx.organizationId,
        projectId: r.projectId,
        pageId: r.pageId,
        clientReviewId: r.id,
        caption: text,
        fileName: name,
        contentType: type,
        size: bytes.byteLength,
        storagePath: path,
        uploadedById: ctx.userId,
      })
      .returning({ id: reviewScreenshot.id });
    if (!row) throw new Error("Insert failed");
    await recordAudit(tx, scoped, {
      entity: "client_review",
      entityId: r.id,
      action: "client_review.screenshot",
      projectId: r.projectId,
      pageId: r.pageId,
      after: { screenshotId: row.id, fileName: name, caption: text },
    });
    return row;
  });
}

/** A review screenshot's bytes, for anyone on its project (clients included). */
export async function readReviewScreenshot(ctx: Ctx, id: string) {
  const row = await db.query.reviewScreenshot.findFirst({
    where: and(
      eq(reviewScreenshot.id, id),
      eq(reviewScreenshot.organizationId, ctx.organizationId),
    ),
  });
  if (!row) throw new NotFoundError("Screenshot");
  await projectCtx(ctx, row.projectId);
  return {
    fileName: row.fileName,
    contentType: row.contentType,
    bytes: await readStoredFile(row.storagePath),
  };
}
