import "server-only";
import { PgBoss } from "pg-boss";

/**
 * Shared pg-boss client. Lazy-started so unit tests that never touch jobs stay free of a
 * worker; production boots it from instrumentation.ts.
 */

export const ESTIMATE_WARNING_QUEUE = "work_item.estimate_warning";
/** Desktop (Web Push) delivery of in-app notifications. */
export const PUSH_QUEUE = "notification.push";
/** Email for notices that hand work to someone. */
export const EMAIL_QUEUE = "notification.email";
/** Every minute: stop task sessions with no activity for IDLE_STOP_MS. */
export const IDLE_STOP_QUEUE = "work_item.idle_stop";
/** Hourly: notify PMs when a project budget reaches its alert level or goes over. */
export const BUDGET_ALERT_QUEUE = "project.budget_alert";
/** Automated checks of a page's staging build. */
export const CHECK_RUN_QUEUE = "page.check_run";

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
    const boss = new PgBoss({
      connectionString: url,
      // The production box is small: a busy moment (e.g. a build) can slow new connections.
      connectionTimeoutMillis: 30_000,
      max: 4,
    });
    // Without a listener, a dropped connection surfaces as an unhandled error. pg-boss retries
    // on its own, so log one short line (at most once a minute) instead of a stack trace.
    let lastLogged = 0;
    boss.on("error", (e: unknown) => {
      const now = Date.now();
      if (now - lastLogged < 60_000) return;
      lastLogged = now;
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[jobs] ${msg.split("\n")[0]} (pg-boss will retry)`);
    });
    await boss.start();
    await boss.createQueue(ESTIMATE_WARNING_QUEUE);
    await boss.createQueue(IDLE_STOP_QUEUE);
    await boss.createQueue(PUSH_QUEUE);
    await boss.createQueue(EMAIL_QUEUE);
    await boss.createQueue(CHECK_RUN_QUEUE);
    await boss.createQueue(BUDGET_ALERT_QUEUE);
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

export type PushPayload = { notificationIds: string[] };

/**
 * Queue desktop delivery for freshly inserted notices. Called inside the notice's transaction,
 * so it starts a few seconds later and retries if the rows aren't committed yet.
 */
export async function queuePush(notificationIds: string[]): Promise<void> {
  if (notificationIds.length === 0) return;
  if (!process.env.VAPID_PRIVATE_KEY) return;
  const boss = await getBoss();
  if (!boss) return;
  try {
    await boss.send(PUSH_QUEUE, { notificationIds } satisfies PushPayload, {
      startAfter: 2,
      retryLimit: 3,
      retryDelay: 5,
    });
  } catch {
    // A push is a convenience; the in-app notice is already stored.
  }
}

/** Queue hand-over emails for freshly inserted notices (same retry-until-committed pattern). */
export async function queueEmail(notificationIds: string[]): Promise<void> {
  if (notificationIds.length === 0) return;
  const boss = await getBoss();
  if (!boss) return;
  try {
    await boss.send(EMAIL_QUEUE, { notificationIds } satisfies PushPayload, {
      startAfter: 2,
      retryLimit: 5,
      retryDelay: 30,
      retryBackoff: true,
    });
  } catch {
    // The in-app notice is already stored; email is an extra channel.
  }
}

export type CheckRunPayload = { organizationId: string; runId: string };

/**
 * Queue an automated check run. Often called inside the transaction that created the run, so
 * it starts a few seconds later and retries while the row isn't committed yet.
 */
export async function queueCheckRun(payload: CheckRunPayload): Promise<void> {
  const boss = await getBoss();
  if (!boss) return;
  try {
    await boss.send(CHECK_RUN_QUEUE, payload, {
      startAfter: 3,
      retryLimit: 5,
      retryDelay: 5,
      // One page fetch + up to 25 link probes, each with its own deadline.
      expireInSeconds: 5 * 60,
    });
  } catch {
    // The run stays "queued" and shows as interrupted after a while; "Run checks" retries it.
  }
}
