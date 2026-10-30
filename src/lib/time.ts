import type { Stage } from "@/server/db/schema/enums";

/**
 * Time on page, derived only from recorded events (stage moves, assignments, task start/finish).
 * This is calendar time a page or task spent somewhere — not hours worked — and anything that
 * wasn't recorded is reported as unknown rather than guessed.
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

/** Task timing state. A task ticked without pressing Start has no known duration. */
export type TaskTiming =
  | { state: "not_started" }
  | { state: "running"; since: Date }
  | { state: "finished"; ms: number }
  | { state: "finished_unknown_start" };

export function taskTiming(t: {
  startedAt: Date | null;
  completedAt: Date | null;
  done: boolean;
}): TaskTiming {
  if (t.done) {
    if (t.startedAt && t.completedAt)
      return {
        state: "finished",
        ms: Math.max(0, t.completedAt.getTime() - t.startedAt.getTime()),
      };
    return { state: "finished_unknown_start" };
  }
  return t.startedAt ? { state: "running", since: t.startedAt } : { state: "not_started" };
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
