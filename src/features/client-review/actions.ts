"use server";

import { z } from "zod";
import { type ActionResult, parse, run, runSafe } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import { CHANGE_REQUEST_TYPES } from "@/server/db/schema/enums";
import { ValidationError } from "@/server/services/errors";
import {
  type PageClientReview,
  addReviewComment as addReviewCommentSvc,
  addReviewScreenshot as addScreenshotSvc,
  decideClientReview as decideSvc,
  getPageClientReview,
  logFeedbackAsChangeRequest as logSvc,
  shareForClientReview as shareSvc,
  withdrawClientReview as withdrawSvc,
} from "@/server/services/client-reviews";

const id = z.string().min(1).max(64);

/** Client review section of the page panel (internal team). */
export async function loadPageClientReview(
  pageId: string,
): Promise<ActionResult<PageClientReview>> {
  return runSafe(async () => {
    const { ctx } = await getCtx();
    return getPageClientReview(ctx, parse(id, pageId));
  });
}

const shareInput = z.object({ pageId: id, message: z.string().trim().max(2000).optional() });

export async function shareForClientReview(
  v: z.input<typeof shareInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const p = parse(shareInput, v);
    await shareSvc(ctx, p.pageId, p.message);
    return null;
  });
}

export async function withdrawClientReview(reviewId: string): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await withdrawSvc(ctx, parse(id, reviewId));
    return null;
  });
}

const decideInput = z.object({
  reviewId: id,
  decision: z.enum(["approved", "changes_requested"]),
  feedback: z.string().trim().max(4000).optional(),
  section: z.string().trim().max(200).optional(),
});

export async function decideClientReview(
  v: z.input<typeof decideInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const p = parse(decideInput, v);
    await decideSvc(ctx, p.reviewId, p.decision, p.feedback, p.section);
    return null;
  });
}

const commentInput = z.object({
  reviewId: id,
  body: z.string().trim().min(1, "Write a comment").max(4000),
  section: z.string().trim().max(200).optional(),
  pin: z
    .object({ screenshotId: id, x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
    .optional(),
});

export async function addReviewComment(
  v: z.input<typeof commentInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const p = parse(commentInput, v);
    await addReviewCommentSvc(ctx, p.reviewId, { body: p.body, section: p.section, pin: p.pin });
    return null;
  });
}

const logInput = z.object({
  commentId: id,
  type: z.enum(CHANGE_REQUEST_TYPES),
  title: z.string().trim().min(1, "Give the change a short title").max(200),
});

export async function logFeedbackAsChangeRequest(
  v: z.input<typeof logInput>,
): Promise<ActionResult<{ key: string }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const p = parse(logInput, v);
    const cr = await logSvc(ctx, p.commentId, { type: p.type, title: p.title });
    return { key: cr.key };
  });
}

/** FormData: `reviewId`, `file` (one image) and optional `caption`. Type is checked by content. */
export async function addReviewScreenshot(
  formData: FormData,
): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const reviewId = parse(id, formData.get("reviewId"));
    const file = formData.get("file");
    if (!(file instanceof File)) throw new ValidationError("Choose an image");
    const caption = parse(
      z.string().trim().max(200).optional(),
      formData.get("caption") || undefined,
    );
    return addScreenshotSvc(ctx, reviewId, file, caption);
  });
}
