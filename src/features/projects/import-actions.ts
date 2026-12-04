"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import {
  IMPORT_SOURCES,
  type ImportPreview,
  MAX_IMPORT_ROWS,
  importPastProjects as importSvc,
} from "@/server/services/past-import";

const cell = z.string().max(2000).optional();
const row = z.object({
  project: z.string().trim().min(1, "Every row needs a project").max(200),
  client: cell,
  category: cell,
  status: cell,
  projectStart: cell,
  projectFinish: cell,
  page: cell,
  url: cell,
  stage: cell,
  pageStart: cell,
  pageFinish: cell,
  designer: cell,
  developer: cell,
  qa: cell,
  designHours: cell,
  devHours: cell,
  qaHours: cell,
  otherHours: cell,
  notes: cell,
});
const input = z.object({
  rows: z.array(row).min(1, "Nothing to import").max(MAX_IMPORT_ROWS),
  source: z.enum(IMPORT_SOURCES),
});

/** Preview only: nothing is written. */
export async function previewPastImport(raw: unknown): Promise<ActionResult<ImportPreview>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(input, raw);
    return importSvc(ctx, v.rows, v.source, { dryRun: true });
  });
}

export async function runPastImport(raw: unknown): Promise<ActionResult<ImportPreview>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(input, raw);
    return importSvc(ctx, v.rows, v.source, { dryRun: false });
  });
}
