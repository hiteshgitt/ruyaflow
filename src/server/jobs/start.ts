import "server-only";
import { getBoss } from "./boss";
import { registerBudgetAlertWorker } from "./budget-alerts";
import { registerEmailWorker } from "./email";
import { registerEstimateWarningWorker } from "./estimate-warning";
import { registerIdleStopWorker } from "./idle-stop";
import { registerPushWorker } from "./push";
import { registerCheckRunWorker } from "./site-checks";

/** Boot pg-boss and register workers. Safe to call once per process. */
export async function startJobs() {
  if (process.env.RUYAFLOW_DISABLE_JOBS === "1") return;
  const boss = await getBoss();
  if (!boss) return;
  await registerEstimateWarningWorker();
  await registerIdleStopWorker();
  await registerPushWorker();
  await registerEmailWorker();
  await registerCheckRunWorker();
  await registerBudgetAlertWorker();
}
