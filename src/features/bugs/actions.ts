"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import { DEFECT_SEVERITIES, DEFECT_STATUSES } from "@/server/db/schema/enums";
import {
  type DefectHistory,
  addDefectAttachments,
  assignDefect,
  getDefectHistory,
  reportDefect,
  updateDefectStatus,
} from "@/server/services/defects";

const id = z.string().min(1).max(64);
const text = z.string().trim().max(4000).optional();

const reportInput = z.object({
  pageId: id,
  title: z.string().trim().min(1, "Describe the bug in a few words").max(200),
  severity: z.enum(DEFECT_SEVERITIES),
  steps: text,
  expected: text,
  actual: text,
  environment: z.string().trim().max(200).optional(),
  section: z.string().trim().max(120).optional(),
  assigneeId: id.nullable().optional(),
});

export async function reportBug(
  input: z.input<typeof reportInput>,
): Promise<ActionResult<{ id: string; key: string }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const { pageId, ...v } = parse(reportInput, input);
    const row = await reportDefect(ctx, pageId, v);
    return { id: row.id, key: row.key };
  });
}

const statusInput = z.object({
  defectId: id,
  to: z.enum(DEFECT_STATUSES),
  reason: z.string().trim().max(2000).optional(),
});

export async function changeBugStatus(
  input: z.input<typeof statusInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(statusInput, input);
    await updateDefectStatus(ctx, v.defectId, v.to, v.reason);
    return null;
  });
}

const assignInput = z.object({ defectId: id, assigneeId: id.nullable() });

export async function assignBug(input: z.input<typeof assignInput>): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(assignInput, input);
    await assignDefect(ctx, v.defectId, v.assigneeId);
    return null;
  });
}

/** FormData: `defectId` + one or more `files`. File type is checked by content in the service. */
export async function uploadBugAttachments(
  formData: FormData,
): Promise<ActionResult<{ count: number }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const defectId = parse(id, formData.get("defectId"));
    const files = formData
      .getAll("files")
      .filter((f): f is File => f instanceof File && f.size > 0);
    const rows = await addDefectAttachments(ctx, defectId, files);
    return { count: rows.length };
  });
}

export async function loadBugHistory(defectId: string): Promise<ActionResult<DefectHistory>> {
  return run(async () => {
    const { ctx } = await getCtx();
    return getDefectHistory(ctx, parse(id, defectId));
  });
}
