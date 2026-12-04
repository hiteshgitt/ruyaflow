import type { Stage } from "@/server/db/schema/enums";

/**
 * Time on page / tasks, derived only from recorded events (stage moves, assignments, sessions).
 * Stage time is calendar cycle time. Task active time is the sum of Start/Pause sessions —
 * never typed hours. Missing recordings stay unknown rather than guessed.
 */

const MINUTE_MS = 60_000;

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

export type SessionSegment = {
  startedAt: Date;
  endedAt: Date | null;
  /** Heartbeat-backed milliseconds. Absent/0 with no heartbeats = no activity data. */
  verifiedMs?: number;
  heartbeatCount?: number;
};

/** Sum of closed segments plus any open segment up to `now`. */
export function activeMs(sessions: SessionSegment[], now = new Date()): number {
  let total = 0;
  for (const s of sessions) total += segmentMs(s, now);
  return total;
}

export function segmentMs(s: Pick<SessionSegment, "startedAt" | "endedAt">, now = new Date()) {
  return Math.max(0, (s.endedAt ?? now).getTime() - s.startedAt.getTime());
}

/* ---------- Proof of work (heartbeats) ---------- */

/** The browser sends a heartbeat this often while a task runs. */
export const HEARTBEAT_INTERVAL_MS = MINUTE_MS;
/**
 * A gap between heartbeats counts as verified only if it is at most this long — a background
 * tab may be throttled to one timer per minute, so allow some slack over the interval.
 */
export const HEARTBEAT_MAX_GAP_MS = 150_000;
/** With no sign of the person for this long, the session stops at the last sign. */
export const IDLE_STOP_MS = 15 * MINUTE_MS;

/**
 * The idle stop actually in force: IDLE_STOP_MINUTES on the server (1–240, e.g. 1 for a quick
 * test, 30 for a longer grace), otherwise IDLE_STOP_MS. A restart applies it; no rebuild.
 */
export function idleStopMs(): number {
  const raw = typeof process === "undefined" ? undefined : process.env.IDLE_STOP_MINUTES;
  const minutes = raw ? Number(raw) : Number.NaN;
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 240) return IDLE_STOP_MS;
  return Math.round(minutes) * MINUTE_MS;
}
/** Idle Detection API threshold: no keyboard/mouse input for this long = idle. */
export const IDLE_DETECT_THRESHOLD_MS = 2 * MINUTE_MS;
/** A person can correct their own session's end within this many days of its start. */
export const ADJUST_WINDOW_MS = 7 * 24 * 60 * MINUTE_MS;
/** Longest stretch of missed time that can be added by hand in one go. */
export const MANUAL_MAX_MS = 12 * 60 * MINUTE_MS;

export type HeartbeatSignal = "active" | "idle" | "unknown";

export type SessionProofState = {
  startedAt: Date;
  lastHeartbeatAt: Date | null;
  lastAliveAt: Date | null;
  heartbeatCount: number;
  verifiedMs: number;
};

/**
 * Fold one heartbeat into a session. Only an "active" beat that follows the previous beat
 * (or the start) within HEARTBEAT_MAX_GAP_MS adds to verified time — a long silence is never
 * back-filled. "idle" beats are recorded but don't count as the person being there.
 */
export function applyHeartbeat(
  s: SessionProofState,
  at: Date,
  signal: HeartbeatSignal,
): Omit<SessionProofState, "startedAt"> {
  const prev = s.lastHeartbeatAt ?? s.startedAt;
  const gap = at.getTime() - prev.getTime();
  const counts = signal === "active" && gap > 0 && gap <= HEARTBEAT_MAX_GAP_MS;
  const later = gap > 0 ? at : prev;
  return {
    lastHeartbeatAt: later,
    lastAliveAt: signal === "idle" ? s.lastAliveAt : maxDate(s.lastAliveAt, at),
    heartbeatCount: s.heartbeatCount + 1,
    verifiedMs: s.verifiedMs + (counts ? gap : 0),
  };
}

/** The latest moment we know the person was there: last non-idle heartbeat, else the start. */
export function lastSignOfLife(s: Pick<SessionProofState, "startedAt" | "lastAliveAt">): Date {
  return maxDate(s.lastAliveAt, s.startedAt) ?? s.startedAt;
}

/**
 * When an open session should end if it is closed at `now`. A fresh session ends now; one
 * with no sign of life for IDLE_STOP_MS ends at that last sign, so a forgotten timer never
 * bills the hours nobody was there.
 */
export function sessionEnd(
  s: Pick<SessionProofState, "startedAt" | "lastAliveAt">,
  now: Date,
  idleMs: number = idleStopMs(),
): { endedAt: Date; idle: boolean } {
  const last = lastSignOfLife(s);
  if (now.getTime() - last.getTime() > idleMs) return { endedAt: last, idle: true };
  return { endedAt: now, idle: false };
}

/** Verified time for a segment, never more than its clocked length (corrections can shorten). */
export function verifiedSegmentMs(s: SessionSegment, now = new Date()): number | null {
  if (!s.heartbeatCount) return null;
  return Math.min(s.verifiedMs ?? 0, segmentMs(s, now));
}

/**
 * Clocked vs verified across sessions. Sessions with no heartbeat have no activity data —
 * "unknown", kept apart from "unverified" (a check ran and did not see the person).
 */
export function proofSummary(sessions: SessionSegment[], now = new Date()) {
  let clockedMs = 0;
  let verifiedMs = 0;
  let noDataMs = 0;
  for (const s of sessions) {
    const ms = segmentMs(s, now);
    clockedMs += ms;
    const v = verifiedSegmentMs(s, now);
    if (v === null) noDataMs += ms;
    else verifiedMs += v;
  }
  return { clockedMs, verifiedMs, unverifiedMs: clockedMs - verifiedMs - noDataMs, noDataMs };
}

function maxDate(a: Date | null, b: Date): Date;
function maxDate(a: Date | null, b: Date | null): Date | null;
function maxDate(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

export function openSession(sessions: SessionSegment[]): SessionSegment | null {
  return sessions.find((s) => s.endedAt === null) ?? null;
}

type TimedFields = {
  ms: number;
  /** Heartbeat-backed part of `ms`; null when no session sent any heartbeat. */
  verifiedMs: number | null;
  estimateMinutes: number | null;
  overEstimate: boolean;
};

/** Task timing from active sessions. Estimate is a label — overtime still counts. */
export type TaskTiming =
  | { state: "not_started" }
  | ({ state: "running"; since: Date } & TimedFields)
  | ({ state: "paused" } & TimedFields)
  | ({ state: "finished" } & TimedFields)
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
  const proof = proofSummary(t.sessions, now);
  const verifiedMs = proof.noDataMs === proof.clockedMs && ms > 0 ? null : proof.verifiedMs;
  const fields = { ms, verifiedMs, estimateMinutes, overEstimate };

  if (t.done) {
    if (t.sessions.length === 0) return { state: "finished_unknown_start" };
    return { state: "finished", ...fields };
  }
  if (open) return { state: "running", since: open.startedAt, ...fields };
  if (t.sessions.length > 0) return { state: "paused", ...fields };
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

const MINUTE = MINUTE_MS;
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

/**
 * Worked time to the minute: "Under 1 min", "45 min", "1 h 40 min". Use this for active
 * (Start/Pause) time; `formatDuration` rounds and suits calendar cycle time.
 */
export function formatActive(ms: number | null): string {
  if (ms === null) return "Unknown";
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 1) return "Under 1 min";
  return formatEstimateMinutes(minutes);
}

/** Format an estimate in minutes for UI labels. */
export function formatEstimateMinutes(minutes: number | null): string {
  if (minutes === null) return "No estimate";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export type LiveState =
  /** Beats arriving and a recent sign of life (system check: keyboard/mouse). */
  | "active"
  /** Beats arriving, a RuyaFlow tab is open, but activity isn't checked (tab-only mode). */
  | "running"
  /** Beats arriving but no sign of life since `since`: the idle stop is coming. */
  | "idle"
  /** No beat for longer than the max gap: RuyaFlow closed, offline or the computer asleep. */
  | "no_signal";

/** What a running timer looks like right now, from its heartbeats. Never claims more than they show. */
export function liveState(
  s: Pick<SessionProofState, "startedAt" | "lastHeartbeatAt" | "lastAliveAt"> & {
    activitySource: "tab" | "system" | null;
  },
  now: Date,
): { state: LiveState; since: Date } {
  const lastBeat = s.lastHeartbeatAt ?? s.startedAt;
  if (now.getTime() - lastBeat.getTime() > HEARTBEAT_MAX_GAP_MS)
    return { state: "no_signal", since: lastBeat };
  const alive = lastSignOfLife(s);
  if (now.getTime() - alive.getTime() > HEARTBEAT_MAX_GAP_MS)
    return { state: "idle", since: alive };
  return { state: s.activitySource === "system" ? "active" : "running", since: s.startedAt };
}
