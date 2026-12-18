"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import { publishStatusReport as publishSvc } from "@/server/services/status-reports";

const input = z.object({
  projectId: z.string().min(1).max(100),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().max(2000).optional(),
});

export async function publishStatusReport(
  raw: z.input<typeof input>,
): Promise<ActionResult<{ id: string; recipients: number }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const { projectId, weekStart, note } = parse(input, raw);
    return publishSvc(ctx, projectId, weekStart, note ?? null);
  });
}
