"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import { CHANGE_REQUEST_SOURCES, CHANGE_REQUEST_TYPES } from "@/server/db/schema/enums";
import {
  completeChangeRequest as completeSvc,
  createChangeRequest as createSvc,
  decideChangeRequest as decideSvc,
  estimateChangeRequest as estimateSvc,
  updateChangeRequest as updateSvc,
} from "@/server/services/change-requests";

const id = z.string().min(1).max(64);

const crInput = z.object({
  title: z.string().trim().min(1, "Describe the change in a short title").max(200),
  type: z.enum(CHANGE_REQUEST_TYPES, "Choose the type of change"),
  source: z.enum(CHANGE_REQUEST_SOURCES),
  description: z.string().trim().max(4000).nullish(),
  requestedByName: z.string().trim().max(200).nullish(),
  pageIds: z.array(id).max(500),
});

const estimate = z.object({
  estimateMinutes: z.number().int().min(0).max(100_000),
  scheduleImpactDays: z.number().int().min(0).max(365).nullish(),
  billable: z.boolean(),
  impact: z.string().trim().max(2000).nullish(),
});

const createInput = z.object({
  projectId: id,
  input: crInput,
  estimate: estimate.nullish(),
});

export async function createChangeRequest(
  v: z.input<typeof createInput>,
): Promise<ActionResult<{ key: string }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const p = parse(createInput, v);
    const cr = await createSvc(ctx, p.projectId, p.input, p.estimate);
    return { key: cr.key };
  });
}

const updateInput = z.object({ id, input: crInput });

export async function updateChangeRequest(
  v: z.input<typeof updateInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const p = parse(updateInput, v);
    await updateSvc(ctx, p.id, p.input);
    return null;
  });
}

const estimateInput = z.object({ id, estimate });

export async function estimateChangeRequest(
  v: z.input<typeof estimateInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const p = parse(estimateInput, v);
    await estimateSvc(ctx, p.id, p.estimate);
    return null;
  });
}

const decideInput = z.object({
  id,
  to: z.enum(["authorized", "rejected"]),
  reason: z.string().trim().max(2000).optional(),
});

export async function decideChangeRequest(
  v: z.input<typeof decideInput>,
): Promise<ActionResult<{ tasks: number }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const p = parse(decideInput, v);
    return decideSvc(ctx, p.id, p.to, p.reason);
  });
}

export async function completeChangeRequest(crId: string): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await completeSvc(ctx, parse(id, crId));
    return null;
  });
}
