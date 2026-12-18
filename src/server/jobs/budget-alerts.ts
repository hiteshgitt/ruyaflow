import "server-only";
import { sendBudgetAlerts } from "@/server/services/budgets";
import { BUDGET_ALERT_QUEUE, getBoss } from "./boss";

/** Every hour, at minute 7 (off the top of the hour): check budgets and alert PMs. */
export async function registerBudgetAlertWorker() {
  const boss = await getBoss();
  if (!boss) return;
  await boss.schedule(BUDGET_ALERT_QUEUE, "7 * * * *");
  await boss.work(BUDGET_ALERT_QUEUE, async () => {
    await sendBudgetAlerts(new Date());
  });
}
