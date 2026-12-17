"use server";

import { z } from "zod";
import { CRITERIA, type CriterionCode } from "@/lib/gates";
import { type ActionResult, parse, run, runSafe } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import {
  ACTIVITY_SIGNALS,
  ACTIVITY_SOURCES,
  APPROVAL_DECISIONS,
  APPROVAL_SCOPES,
  CHECK_STATUSES,
  STAGES,
  WORK_ITEM_TYPES,
} from "@/server/db/schema/enums";
import { updateChecklistItem as updateChecklistItemSvc } from "@/server/services/checklists";
import { recordApproval as recordApprovalSvc } from "@/server/services/approvals";
import { requestException as requestExceptionSvc } from "@/server/services/exceptions";
import { transitionPage, type TransitionResult } from "@/server/services/gates";
import { setPageLink as setPageLinkSvc } from "@/server/services/links";
import { getPageDetail, type PageDetail } from "@/server/services/pages";
import {
  type PageChecks,
  listCheckRuns,
  requestCheckRun as requestCheckRunSvc,
} from "@/server/services/site-checks";
import { assignPageOwner } from "@/server/services/projects";
import { getPageTime } from "@/server/services/time";
import { ValidationError } from "@/server/services/errors";
import {
  addWorkItem as addWorkItemSvc,
  adjustWorkItemSession as adjustWorkItemSessionSvc,
  assignWorkItem as assignWorkItemSvc,
  pauseWorkItem as pauseWorkItemSvc,
  recordHeartbeat as recordHeartbeatSvc,
  removeWorkItem as removeWorkItemSvc,
  setWorkItemEstimate as setWorkItemEstimateSvc,
  setWorkItemState as setWorkItemStateSvc,
  startWorkItem as startWorkItemSvc,
} from "@/server/services/work-items";

export type { ActionResult };

const id = z.string().min(1).max(64);
const criterionCode = z.enum(Object.keys(CRITERIA) as [CriterionCode, ...CriterionCode[]]);

export async function loadPageDetail(pageId: string): Promise<ActionResult<PageDetail>> {
  return run(async () => {
    const { ctx } = await getCtx();
    return getPageDetail(ctx, parse(id, pageId));
  });
}

/** Automated check runs for the QA tab; polled while a run is queued or running. */
export async function loadPageChecks(pageId: string): Promise<ActionResult<PageChecks>> {
  return runSafe(async () => {
    const { ctx } = await getCtx();
    return listCheckRuns(ctx, parse(id, pageId));
  });
}

export async function requestCheckRun(pageId: string): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await requestCheckRunSvc(ctx, parse(id, pageId));
    return null;
  });
}

const transitionInput = z.object({
  pageId: id,
  to: z.enum(STAGES),
  reason: z.string().trim().max(2000).optional(),
});

export async function transition(
  input: z.input<typeof transitionInput>,
): Promise<ActionResult<TransitionResult>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(transitionInput, input);
    return transitionPage(ctx, v.pageId, v.to, { reason: v.reason });
  });
}

const exceptionInput = z.object({
  pageId: id,
  gate: z.enum(STAGES),
  scope: z.array(criterionCode).min(1, "Pick at least one criterion"),
  reason: z.string().trim().min(1, "A reason is required").max(2000),
  condition: z.string().trim().max(500).optional(),
  expiresAt: z.coerce.date().optional(),
});

export async function requestException(
  input: z.input<typeof exceptionInput>,
): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const { pageId, ...v } = parse(exceptionInput, input);
    if (v.expiresAt && v.expiresAt <= new Date())
      throw new ValidationError("Expiry must be in the future");
    const row = await requestExceptionSvc(ctx, pageId, v);
    return { id: row.id };
  });
}

const approvalInput = z.object({
  pageId: id,
  scope: z.enum(APPROVAL_SCOPES),
  decision: z.enum(APPROVAL_DECISIONS),
  comment: z.string().trim().max(2000).optional(),
});

export async function recordApproval(
  input: z.input<typeof approvalInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const { pageId, ...v } = parse(approvalInput, input);
    await recordApprovalSvc(ctx, pageId, v);
    return null;
  });
}

const ownerInput = z.object({ pageId: id, ownerId: id.nullable() });

export async function assignOwner(input: z.input<typeof ownerInput>): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(ownerInput, input);
    await assignPageOwner(ctx, v.pageId, v.ownerId);
    return null;
  });
}

const linkInput = z.object({
  pageId: id,
  kind: z.enum(["design", "build"]),
  url: z.string().trim().min(1, "Paste a link").max(2000),
});

export async function setPageLink(
  input: z.input<typeof linkInput>,
): Promise<ActionResult<{ changed: boolean; invalidatedApprovals: number }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(linkInput, input);
    return setPageLinkSvc(ctx, v.pageId, v.kind, v.url);
  });
}

const checkInput = z.object({
  itemId: id,
  status: z.enum(CHECK_STATUSES),
  note: z.string().trim().max(2000).optional(),
  evidenceUrl: z.string().trim().max(2000).optional(),
});

export async function updateChecklistItem(
  input: z.input<typeof checkInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const { itemId, ...v } = parse(checkInput, input);
    await updateChecklistItemSvc(ctx, itemId, v);
    return null;
  });
}

const workItemAddInput = z.object({
  pageId: id,
  title: z.string().trim().min(1, "Describe the task").max(300),
  type: z.enum(WORK_ITEM_TYPES),
  assigneeId: id.nullable().optional(),
});

export async function addWorkItem(
  input: z.input<typeof workItemAddInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(workItemAddInput, input);
    await addWorkItemSvc(ctx, v.pageId, v);
    return null;
  });
}

const workItemEstimateInput = z.object({
  itemId: id,
  estimateMinutes: z
    .number()
    .int()
    .min(1)
    .max(60 * 24 * 14),
});

export async function setWorkItemEstimate(
  input: z.input<typeof workItemEstimateInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(workItemEstimateInput, input);
    await setWorkItemEstimateSvc(ctx, v.itemId, v.estimateMinutes);
    return null;
  });
}

const workItemAssignInput = z.object({
  itemId: id,
  assigneeId: id.nullable(),
});

export async function assignWorkItem(
  input: z.input<typeof workItemAssignInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(workItemAssignInput, input);
    await assignWorkItemSvc(ctx, v.itemId, v.assigneeId);
    return null;
  });
}

const workItemStateInput = z.object({
  itemId: id,
  state: z.enum(["open", "done", "excluded"]),
  reason: z.string().trim().max(1000).optional(),
});

export async function setWorkItemState(
  input: z.input<typeof workItemStateInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(workItemStateInput, input);
    await setWorkItemStateSvc(ctx, v.itemId, v.state, v.reason);
    return null;
  });
}

export async function removeWorkItem(itemId: string): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await removeWorkItemSvc(ctx, parse(id, itemId));
    return null;
  });
}

export async function startWorkItem(itemId: string): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await startWorkItemSvc(ctx, parse(id, itemId));
    return null;
  });
}

export async function pauseWorkItem(itemId: string): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await pauseWorkItemSvc(ctx, parse(id, itemId));
    return null;
  });
}

const heartbeatInput = z.object({
  signal: z.enum(ACTIVITY_SIGNALS),
  source: z.enum(ACTIVITY_SOURCES),
});

/** Proof-of-work heartbeat from the running-task chip; returns the running task (or null). */
export async function sendHeartbeat(
  input: z.input<typeof heartbeatInput>,
): Promise<ActionResult<Awaited<ReturnType<typeof recordHeartbeatSvc>>>> {
  return runSafe(async () => {
    const { ctx } = await getCtx();
    return recordHeartbeatSvc(ctx, parse(heartbeatInput, input));
  });
}

const sessionAdjustInput = z.object({
  sessionId: id,
  endedAt: z.coerce.date(),
  reason: z.string().trim().min(1, "Say why the time is being corrected").max(500),
});

/** Correct the end of your own session, with a reason. The original end is kept. */
export async function adjustWorkItemSession(
  input: z.input<typeof sessionAdjustInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(sessionAdjustInput, input);
    await adjustWorkItemSessionSvc(ctx, v.sessionId, v);
    return null;
  });
}

export async function loadPageTime(
  pageId: string,
): Promise<ActionResult<Awaited<ReturnType<typeof getPageTime>>>> {
  return run(async () => {
    const { ctx } = await getCtx();
    return getPageTime(ctx, parse(id, pageId));
  });
}
