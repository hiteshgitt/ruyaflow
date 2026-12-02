import type { Stage } from "@/server/db/schema/enums";

/**
 * Time on page / tasks, derived only from recorded events (stage moves, assignments, sessions).
 * Stage time is calendar cycle time. Task active time is the sum of Start/Pause sessions —
 * never typed hours. Missing recordings stay unknown rather than guessed.
 */

/** Which assignment is responsible for the work in each stage. "done" has nobody. */
export const STAGE_SLOT = {
  design: "designer",
  development: "developer",
  qa: "qa",
  internal_review: "owner",
} as const satisfies Partial<Record<Stage, string>>;
export type TimedStage = keyof typeof STAGE_SLOT;
export type ResponsibleSlot = (typeof STAGE_SLOT)[TimedStage];
export const TIMED_STAGES = Object.keys(STAGE_SLOT) as TimedStage[];

export type StageMove = { at: Date; from: Stage; to: Stage; rework: boolean };

/** One continuous stretch in a stage. `end` is null while the page is still there. */
export type StageSpan = { stage: Stage; start: Date; end: Date | null; viaRework: boolean };

export function stageSpans(createdAt: Date, moves: StageMove[], current: Stage): StageSpan[] {
  const sorted = [...moves].sort((a, b) => a.at.getTime() - b.at.getTime());
  const spans: StageSpan[] = [];
  let stage: Stage = sorted[0]?.from ?? current;
  let start = createdAt;
  let viaRework = false;
  for (const m of sorted) {
    spans.push({ stage, start, end: m.at, viaRework });
    stage = m.to;
    start = m.at;
    viaRework = m.rework;
  }
  spans.push({ stage, start, end: stage === "done" ? start : null, viaRework });
  return spans.filter((s) => s.stage !== "done");
}

export function spanMs(s: Pick<StageSpan, "start" | "end">, now = new Date()): number {
  return Math.max(0, (s.end ?? now).getTime() - s.start.getTime());
}

/** Rework rounds = times the page was sent back to an earlier stage. */
export function reworkRounds(moves: StageMove[]): number {
  return moves.filter((m) => m.rework).length;
}

/** When the page reached done for the last time, or null if it isn't done. */
export function finishedAt(spans: StageSpan[], moves: StageMove[], current: Stage): Date | null {
  if (current !== "done") return null;
  const last = [...moves]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .find((m) => m.to === "done");
  return last?.at ?? spans.at(-1)?.end ?? null;
}

export type AssignmentChange = { at: Date; from: string | null; to: string | null };

/**
 * Who held a slot at a moment, rebuilt from assignment history: the last change at or before
 * `at`; before the first recorded change, whoever that change replaced; with no history at
 * all, the current assignee.
 */
export function holderAt(
  changes: AssignmentChange[],
  at: Date,
  current: string | null,
): string | null {
  const sorted = [...changes].sort((a, b) => a.at.getTime() - b.at.getTime());
  if (sorted.length === 0) return current;
  let holder = sorted[0]?.from ?? null;
  for (const c of sorted) {
    if (c.at.getTime() > at.getTime()) break;
    holder = c.to;
  }
  return holder;
}

export type SessionSegment = { startedAt: Date; endedAt: Date | null };

/** Sum of closed segments plus any open segment up to `now`. */
export function activeMs(sessions: SessionSegment[], now = new Date()): number {
  let total = 0;
  for (const s of sessions) {
    total += Math.max(0, (s.endedAt ?? now).getTime() - s.startedAt.getTime());
  }
  return total;
}

export function openSession(sessions: SessionSegment[]): SessionSegment | null {
  return sessions.find((s) => s.endedAt === null) ?? null;
}

/** Task timing from active sessions. Estimate is a label — overtime still counts. */
export type TaskTiming =
  | { state: "not_started" }
  | {
      state: "running";
      since: Date;
      ms: number;
      estimateMinutes: number | null;
      overEstimate: boolean;
    }
  | {
      state: "paused";
      ms: number;
      estimateMinutes: number | null;
      overEstimate: boolean;
    }
  | {
      state: "finished";
      ms: number;
      estimateMinutes: number | null;
      overEstimate: boolean;
    }
  | { state: "finished_unknown_start" };

export function taskTiming(
  t: {
    done: boolean;
    estimateMinutes: number | null;
    sessions: SessionSegment[];
  },
  now = new Date(),
): TaskTiming {
  const estimateMinutes = t.estimateMinutes;
  const ms = activeMs(t.sessions, now);
  const overEstimate =
    estimateMinutes !== null && estimateMinutes > 0 && ms > estimateMinutes * MINUTE;
  const open = openSession(t.sessions);

  if (t.done) {
    if (t.sessions.length === 0) return { state: "finished_unknown_start" };
    return { state: "finished", ms, estimateMinutes, overEstimate };
  }
  if (open) {
    return { state: "running", since: open.startedAt, ms, estimateMinutes, overEstimate };
  }
  if (t.sessions.length > 0) {
    return { state: "paused", ms, estimateMinutes, overEstimate };
  }
  return { state: "not_started" };
}

/**
 * Milliseconds until active time reaches (estimate − 10 min). Null when there is nothing to
 * schedule (estimate ≤ 10 min, or already past the threshold).
 */
export function estimateWarnDelayMs(estimateMinutes: number, activeMsSoFar: number): number | null {
  if (estimateMinutes <= 10) return null;
  const warnAtMs = (estimateMinutes - 10) * MINUTE;
  const delay = warnAtMs - activeMsSoFar;
  return delay > 0 ? delay : null;
}

export function average(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Compact calendar duration: "12 min", "5 h", "3.5 days". */
export function formatDuration(ms: number | null): string {
  if (ms === null) return "Unknown";
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} min`;
  if (ms < DAY) return `${Math.round(ms / HOUR)} h`;
  const days = Math.round((ms / DAY) * 10) / 10;
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** Format an estimate in minutes for UI labels. */
export function formatEstimateMinutes(minutes: number | null): string {
  if (minutes === null) return "No estimate";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
