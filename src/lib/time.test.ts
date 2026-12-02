import { describe, expect, it } from "vitest";
import {
  activeMs,
  average,
  estimateWarnDelayMs,
  finishedAt,
  formatDuration,
  formatEstimateMinutes,
  holderAt,
  reworkRounds,
  spanMs,
  stageSpans,
  taskTiming,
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
