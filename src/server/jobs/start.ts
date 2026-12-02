import "server-only";
import { getBoss } from "./boss";
import { registerEstimateWarningWorker } from "./estimate-warning";

/** Boot pg-boss and register workers. Safe to call once per process. */
export async function startJobs() {
  if (process.env.RUYAFLOW_DISABLE_JOBS === "1") return;
  const boss = await getBoss();
  if (!boss) return;
  await registerEstimateWarningWorker();
}
