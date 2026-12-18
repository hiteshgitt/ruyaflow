"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import { BUDGET_KINDS } from "@/server/db/schema/enums";
import { setProjectBudget as setSvc } from "@/server/services/budgets";

const input = z.object({
  projectId: z.string().min(1).max(100),
  budget: z
    .object({
      kind: z.enum(BUDGET_KINDS),
      hours: z.number().positive("Enter the budget in hours").max(100_000),
      alertPercent: z.number().int().min(1).max(100),
      note: z.string().max(500).optional(),
    })
    .nullable(),
});

export async function setProjectBudget(raw: z.input<typeof input>): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const { projectId, budget } = parse(input, raw);
    await setSvc(ctx, projectId, budget);
    return null;
  });
}
