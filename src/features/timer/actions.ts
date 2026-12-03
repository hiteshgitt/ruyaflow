"use server";

import { z } from "zod";
import { type ActionResult, parse, run, runSafe } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import {
  type PushSubscriptionInput,
  hasPushSubscription,
  pushConfigured,
  removePushSubscription,
  savePushSubscription,
} from "@/server/services/push";
import {
  type MyWorkItem,
  addMissedTime,
  listMyWork,
  pauseTimer,
  startFromNotification,
  startTimer,
} from "@/server/services/timers";

const id = z.string().min(1).max(64);
const target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("task"), workItemId: id }),
  z.object({ kind: z.literal("bug"), defectId: id }),
  z.object({ kind: z.literal("stage"), pageId: id }),
]);

export async function startWork(input: z.input<typeof target>): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await startTimer(ctx, parse(target, input));
    return null;
  });
}

/** Pause whatever the caller has running (or the given target's timer). */
export async function pauseWork(input?: z.input<typeof target>): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await pauseTimer(ctx, input ? parse(target, input) : undefined);
    return null;
  });
}

export async function loadMyWork(): Promise<ActionResult<MyWorkItem[]>> {
  return runSafe(async () => {
    const { ctx } = await getCtx();
    return listMyWork(ctx);
  });
}

export async function startFromNotice(notificationId: string): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await startFromNotification(ctx, parse(id, notificationId));
    return null;
  });
}

const missedInput = z.object({
  target,
  startedAt: z.coerce.date(),
  endedAt: z.coerce.date(),
  reason: z.string().trim().min(1, "Say why this time wasn't clocked").max(500),
});

/** Add time you forgot to clock — flagged as manual and never counted as verified. */
export async function addMissed(input: z.input<typeof missedInput>): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(missedInput, input);
    await addMissedTime(ctx, v.target, v);
    return null;
  });
}

const subscription = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  userAgent: z.string().max(300).nullish(),
});

export async function subscribePush(
  input: z.input<typeof subscription>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await savePushSubscription(ctx, parse(subscription, input) as PushSubscriptionInput);
    return null;
  });
}

export async function unsubscribePush(endpoint: string): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await removePushSubscription(ctx, parse(z.string().url().max(2000), endpoint));
    return null;
  });
}

export async function pushStatus(): Promise<
  ActionResult<{ configured: boolean; subscribed: boolean }>
> {
  return runSafe(async () => {
    const { ctx } = await getCtx();
    return { configured: pushConfigured(), subscribed: await hasPushSubscription(ctx) };
  });
}
