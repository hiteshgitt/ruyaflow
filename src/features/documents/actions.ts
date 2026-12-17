"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import {
  type PageDocuments,
  listPageDocuments,
  setDocumentLinks as setDocumentLinksSvc,
} from "@/server/services/documents";

const id = z.string().min(1).max(100);

const linksInput = z.object({
  documentId: id,
  pages: z.array(z.object({ pageId: id, note: z.string().trim().max(300).optional() })).max(500),
  changeRequestIds: z.array(id).max(500),
});

export async function setDocumentLinks(
  input: z.input<typeof linksInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const { documentId, ...links } = parse(linksInput, input);
    await setDocumentLinksSvc(ctx, documentId, links);
    return null;
  });
}

export async function loadPageDocuments(pageId: string): Promise<ActionResult<PageDocuments>> {
  return run(async () => {
    const { ctx } = await getCtx();
    return listPageDocuments(ctx, parse(id, pageId));
  });
}
