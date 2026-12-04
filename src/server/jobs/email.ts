import "server-only";
import { deliverEmail } from "@/server/services/notification-email";
import { EMAIL_QUEUE, type PushPayload, getBoss } from "./boss";

/** Send hand-over emails. Retries (via pg-boss) while notices aren't committed or SMTP fails. */
export async function registerEmailWorker() {
  const boss = await getBoss();
  if (!boss) return;
  await boss.work<PushPayload>(EMAIL_QUEUE, async ([job]) => {
    if (!job) return;
    const found = await deliverEmail(job.data.notificationIds);
    if (found === 0) throw new Error("Notices not committed yet");
  });
}
