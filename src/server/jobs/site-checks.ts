import "server-only";
import { executeCheckRun } from "@/server/services/site-checks";
import { CHECK_RUN_QUEUE, type CheckRunPayload, getBoss } from "./boss";

/** One run at a time per process: the production box is small and runs fetch the network. */
export async function registerCheckRunWorker() {
  const boss = await getBoss();
  if (!boss) return;
  await boss.work<CheckRunPayload>(CHECK_RUN_QUEUE, async ([job]) => {
    if (!job) return;
    const done = await executeCheckRun(job.data.organizationId, job.data.runId);
    if (!done) throw new Error("Check run not committed yet");
  });
}
