import "server-only";
import { stopIdleSessions } from "@/server/services/work-items";
import { IDLE_STOP_QUEUE, getBoss } from "./boss";

/** Schedule the every-minute sweep that stops forgotten task timers at the last activity. */
export async function registerIdleStopWorker() {
  const boss = await getBoss();
  if (!boss) return;
  await boss.schedule(IDLE_STOP_QUEUE, "* * * * *");
  await boss.work(IDLE_STOP_QUEUE, async () => {
    await stopIdleSessions(new Date());
  });
}
