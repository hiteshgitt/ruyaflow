import "server-only";
import { PgBoss } from "pg-boss";

/**
 * Shared pg-boss client. Lazy-started so unit tests that never touch jobs stay free of a
 * worker; production boots it from instrumentation.ts.
 */

export const ESTIMATE_WARNING_QUEUE = "work_item.estimate_warning";

type BossHandle = PgBoss;

const globalForBoss = globalThis as unknown as {
  pgBoss?: BossHandle;
  pgBossStarting?: Promise<BossHandle>;
};

export async function getBoss(): Promise<BossHandle | null> {
  if (process.env.RUYAFLOW_DISABLE_JOBS === "1") return null;
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (globalForBoss.pgBoss) return globalForBoss.pgBoss;
  if (globalForBoss.pgBossStarting) return globalForBoss.pgBossStarting;

  globalForBoss.pgBossStarting = (async () => {
    const boss = new PgBoss(url);
    await boss.start();
    await boss.createQueue(ESTIMATE_WARNING_QUEUE);
    globalForBoss.pgBoss = boss;
    return boss;
  })();

  try {
    return await globalForBoss.pgBossStarting;
  } finally {
    globalForBoss.pgBossStarting = undefined;
  }
}

export type EstimateWarningPayload = {
  organizationId: string;
  workItemId: string;
  userId: string;
  /** ISO timestamp of estimateSetAt when the job was scheduled — ignore if estimate changed. */
  estimateSetAt: string;
};

/** Schedule the estimate-minus-10m warning. Returns the job id, or null when skipped. */
export async function scheduleEstimateWarning(
  payload: EstimateWarningPayload,
  delayMs: number,
  previousJobId: string | null,
): Promise<string | null> {
  const boss = await getBoss();
  if (!boss || delayMs <= 0) return null;
  if (previousJobId) await cancelEstimateWarningJob(previousJobId);
  const seconds = Math.max(1, Math.ceil(delayMs / 1000));
  return boss.sendAfter(ESTIMATE_WARNING_QUEUE, payload, null, seconds);
}

export async function cancelEstimateWarningJob(jobId: string | null | undefined): Promise<void> {
  if (!jobId) return;
  const boss = await getBoss();
  if (!boss) return;
  try {
    await boss.cancel(ESTIMATE_WARNING_QUEUE, jobId);
  } catch {
    // Job may already have run or been cancelled — safe to ignore.
  }
}
