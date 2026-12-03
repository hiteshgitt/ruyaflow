import { describe, expect, it } from "vitest";
import {
  IDLE_STOP_MS,
  activeMs,
  applyHeartbeat,
  average,
  estimateWarnDelayMs,
  finishedAt,
  formatActive,
  formatDuration,
  formatEstimateMinutes,
  holderAt,
  lastSignOfLife,
  proofSummary,
  reworkRounds,
  sessionEnd,
  spanMs,
  stageSpans,
  taskTiming,
  verifiedSegmentMs,
  type StageMove,
} from "./time";

const d = (day: number, hour = 0) => new Date(Date.UTC(2026, 9, day, hour));
const MINUTE = 60_000;

describe("stage spans", () => {
  const moves: StageMove[] = [
    { at: d(3), from: "design", to: "development", rework: false },
    { at: d(5), from: "development", to: "design", rework: true },
    { at: d(6), from: "design", to: "development", rework: false },
  ];

  it("splits time into stretches, marking ones entered by rework", () => {
    const spans = stageSpans(d(1), moves, "development");
    expect(spans.map((s) => [s.stage, s.viaRework])).toEqual([
      ["design", false],
      ["development", false],
      ["design", true],
      ["development", false],
    ]);
    expect(spans.at(-1)?.end).toBeNull();
    expect(spanMs(spans[0] ?? { start: d(1), end: d(1) })).toBe(2 * 86_400_000);
    expect(spanMs({ start: d(6), end: null }, d(7, 12))).toBe(36 * 3_600_000);
    expect(reworkRounds(moves)).toBe(1);
  });

  it("a page with no moves has one open stretch in its current stage", () => {
    expect(stageSpans(d(1), [], "design")).toEqual([
      { stage: "design", start: d(1), end: null, viaRework: false },
    ]);
  });

  it("stops the clock when the page is done", () => {
    const done: StageMove[] = [{ at: d(9), from: "internal_review", to: "done", rework: false }];
    const spans = stageSpans(d(8), done, "done");
    expect(spans).toEqual([{ stage: "internal_review", start: d(8), end: d(9), viaRework: false }]);
    expect(finishedAt(spans, done, "done")).toEqual(d(9));
    expect(finishedAt(spans, done, "qa")).toBeNull();
  });
});

describe("who held a slot", () => {
  const changes = [
    { at: d(2), from: "ambika", to: "riya" },
    { at: d(4), from: "riya", to: null },
  ];
  it("rebuilds the holder from assignment history", () => {
    expect(holderAt(changes, d(1), "zed")).toBe("ambika");
    expect(holderAt(changes, d(3), "zed")).toBe("riya");
    expect(holderAt(changes, d(5), "zed")).toBeNull();
    expect(holderAt([], d(5), "zed")).toBe("zed");
  });
});

describe("active sessions", () => {
  it("sums closed segments and open ones to now", () => {
    const sessions = [
      { startedAt: d(1, 0), endedAt: d(1, 2) },
      { startedAt: d(1, 4), endedAt: null },
    ];
    expect(activeMs(sessions, d(1, 5))).toBe(3 * 3_600_000);
  });

  it("task timing covers not started, running, paused, finished, unknown", () => {
    expect(taskTiming({ done: false, estimateMinutes: null, sessions: [] })).toEqual({
      state: "not_started",
    });
    expect(
      taskTiming(
        {
          done: false,
          estimateMinutes: 120,
          sessions: [{ startedAt: d(1), endedAt: null }],
        },
        d(1, 1),
      ),
    ).toMatchObject({ state: "running", ms: 3_600_000, overEstimate: false });
    expect(
      taskTiming({
        done: false,
        estimateMinutes: 60,
        sessions: [{ startedAt: d(1), endedAt: d(1, 2) }],
      }),
    ).toMatchObject({ state: "paused", ms: 2 * 3_600_000, overEstimate: true });
    expect(
      taskTiming({
        done: true,
        estimateMinutes: 60,
        sessions: [{ startedAt: d(1), endedAt: d(1, 1) }],
      }),
    ).toMatchObject({ state: "finished", ms: 3_600_000, overEstimate: false });
    expect(taskTiming({ done: true, estimateMinutes: 30, sessions: [] })).toEqual({
      state: "finished_unknown_start",
    });
  });

  it("schedules the 10-min warning only while still before the threshold", () => {
    expect(estimateWarnDelayMs(5, 0)).toBeNull();
    expect(estimateWarnDelayMs(60, 0)).toBe(50 * MINUTE);
    expect(estimateWarnDelayMs(60, 50 * MINUTE)).toBeNull();
    expect(estimateWarnDelayMs(120, 30 * MINUTE)).toBe(80 * MINUTE);
  });
});

describe("formatting", () => {
  it("formats calendar durations and unknowns", () => {
    expect(formatDuration(null)).toBe("Unknown");
    expect(formatDuration(10_000)).toBe("1 min");
    expect(formatDuration(5 * 3_600_000)).toBe("5 h");
    expect(formatDuration(86_400_000)).toBe("1 day");
    expect(formatDuration(3.46 * 86_400_000)).toBe("3.5 days");
    expect(formatEstimateMinutes(null)).toBe("No estimate");
    expect(formatEstimateMinutes(45)).toBe("45 min");
    expect(formatEstimateMinutes(120)).toBe("2 h");
    expect(formatEstimateMinutes(90)).toBe("1 h 30 min");
    expect(average([])).toBeNull();
    expect(average([2, 4])).toBe(3);
  });
});

describe("proof of work", () => {
  const start = d(1, 9);
  const at = (min: number) => new Date(start.getTime() + min * MINUTE);
  const fresh = {
    startedAt: start,
    lastHeartbeatAt: null,
    lastAliveAt: null,
    heartbeatCount: 0,
    verifiedMs: 0,
  };

  it("adds short gaps that end in an active beat, never a long silence", () => {
    let s = { ...fresh, ...applyHeartbeat(fresh, at(1), "active") };
    expect(s.verifiedMs).toBe(MINUTE);
    s = { ...s, ...applyHeartbeat(s, at(2), "active") };
    expect(s.verifiedMs).toBe(2 * MINUTE);
    // 30 minutes of silence (laptop asleep) is not back-filled.
    s = { ...s, ...applyHeartbeat(s, at(32), "active") };
    expect(s.verifiedMs).toBe(2 * MINUTE);
    expect(s.heartbeatCount).toBe(3);
    expect(s.lastAliveAt).toEqual(at(32));
  });

  it("idle beats count as checks but not as presence; unknown beats keep the session alive", () => {
    let s = { ...fresh, ...applyHeartbeat(fresh, at(1), "idle") };
    expect(s.verifiedMs).toBe(0);
    expect(s.lastAliveAt).toBeNull();
    s = { ...s, ...applyHeartbeat(s, at(2), "unknown") };
    expect(s.verifiedMs).toBe(0);
    expect(s.lastAliveAt).toEqual(at(2));
  });

  it("an out-of-order beat never moves time backwards", () => {
    const s = { ...fresh, ...applyHeartbeat(fresh, at(2), "active") };
    const late = applyHeartbeat(s, at(1), "active");
    expect(late.lastHeartbeatAt).toEqual(at(2));
    expect(late.verifiedMs).toBe(s.verifiedMs);
  });

  it("ends a session now while fresh, at the last sign of life once stale", () => {
    expect(sessionEnd({ startedAt: start, lastAliveAt: at(10) }, at(20))).toEqual({
      endedAt: at(20),
      idle: false,
    });
    // Forgot to pause over a weekend: the clock stops at the last activity.
    expect(sessionEnd({ startedAt: start, lastAliveAt: at(40) }, d(4, 9))).toEqual({
      endedAt: at(40),
      idle: true,
    });
    // No heartbeat ever: the start is the last sign of life.
    expect(sessionEnd({ startedAt: start, lastAliveAt: null }, at(16))).toEqual({
      endedAt: start,
      idle: true,
    });
    expect(lastSignOfLife({ startedAt: start, lastAliveAt: null })).toEqual(start);
  });

  it("keeps clocked, verified, unverified and no-data apart", () => {
    const summary = proofSummary(
      [
        { startedAt: at(0), endedAt: at(60), verifiedMs: 50 * MINUTE, heartbeatCount: 60 },
        { startedAt: at(60), endedAt: at(90), verifiedMs: 0, heartbeatCount: 0 },
        // A correction shortened this session below its verified counter: capped.
        { startedAt: at(90), endedAt: at(100), verifiedMs: 20 * MINUTE, heartbeatCount: 20 },
      ],
      at(200),
    );
    expect(summary).toEqual({
      clockedMs: 100 * MINUTE,
      verifiedMs: 60 * MINUTE,
      unverifiedMs: 10 * MINUTE,
      noDataMs: 30 * MINUTE,
    });
    expect(
      verifiedSegmentMs({ startedAt: at(0), endedAt: at(5), verifiedMs: 0, heartbeatCount: 0 }),
    ).toBeNull();
  });

  it("task timing reports verified time, or null when no session sent checks", () => {
    const t = taskTiming({
      done: true,
      estimateMinutes: 60,
      sessions: [
        { startedAt: at(0), endedAt: at(30), verifiedMs: 25 * MINUTE, heartbeatCount: 30 },
      ],
    });
    expect(t).toMatchObject({ state: "finished", ms: 30 * MINUTE, verifiedMs: 25 * MINUTE });
    const legacy = taskTiming({
      done: true,
      estimateMinutes: 60,
      sessions: [{ startedAt: at(0), endedAt: at(30) }],
    });
    expect(legacy).toMatchObject({ state: "finished", verifiedMs: null });
  });

  it("formats worked time to the minute", () => {
    expect(formatActive(null)).toBe("Unknown");
    expect(formatActive(20_000)).toBe("Under 1 min");
    expect(formatActive(45 * MINUTE + 59_000)).toBe("45 min");
    expect(formatActive(100 * MINUTE)).toBe("1 h 40 min");
    expect(formatActive(120 * MINUTE)).toBe("2 h");
    expect(IDLE_STOP_MS).toBe(15 * MINUTE);
  });
});
