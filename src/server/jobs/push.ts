import "server-only";
import { deliverPush } from "@/server/services/push";
import { PUSH_QUEUE, type PushPayload, getBoss } from "./boss";

/** Deliver queued desktop pushes. Retries (via pg-boss) while the notices aren't committed. */
export async function registerPushWorker() {
  const boss = await getBoss();
  if (!boss) return;
  await boss.work<PushPayload>(PUSH_QUEUE, async ([job]) => {
    if (!job) return;
    const found = await deliverPush(job.data.notificationIds);
    if (found === 0) throw new Error("Notices not committed yet");
  });
}
