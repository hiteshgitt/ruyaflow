"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import {
  type PageBrief,
  type StoredBrief,
  decidePageBrief as decidePageBriefSvc,
  generatePageBrief as generatePageBriefSvc,
  getPageBrief,
} from "@/server/services/ai-briefs";

const id = z.string().min(1).max(100);

export async function loadPageBrief(pageId: string): Promise<ActionResult<PageBrief>> {
  return run(async () => {
    const { ctx } = await getCtx();
    return getPageBrief(ctx, parse(id, pageId));
  });
}

export async function generatePageBrief(pageId: string): Promise<ActionResult<StoredBrief>> {
  return run(async () => {
    const { ctx } = await getCtx();
    return generatePageBriefSvc(ctx, parse(id, pageId));
  });
}

const decideInput = z.object({ briefId: id, disposition: z.enum(["accepted", "rejected"]) });

export async function decidePageBrief(
  input: z.input<typeof decideInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const { briefId, disposition } = parse(decideInput, input);
    await decidePageBriefSvc(ctx, briefId, disposition);
    return null;
  });
}
