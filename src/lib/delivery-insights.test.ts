import { describe, expect, it } from "vitest";
import {
  type InsightPage,
  formatDays,
  formatPercent,
  median,
  projectInsights,
} from "./delivery-insights";

const D = 86_400_000;
const t0 = new Date("2026-11-01T00:00:00Z");
const at = (days: number) => new Date(t0.getTime() + days * D);
const now = at(60);

/** design 2d → dev 3d → qa 1d → review 1d → done (7 days, no rework). */
const clean: InsightPage = {
  createdAt: at(0),
  stage: "done",
  moves: [
    { at: at(2), from: "design", to: "development", rework: false },
    { at: at(5), from: "development", to: "qa", rework: false },
    { at: at(6), from: "qa", to: "internal_review", rework: false },
    { at: at(7), from: "internal_review", to: "done", rework: false },
  ],
};
/** Sent back from QA once, then done at day 13. */
const reworked: InsightPage = {
  createdAt: at(0),
  stage: "done",
  moves: [
    { at: at(1), from: "design", to: "development", rework: false },
    { at: at(4), from: "development", to: "qa", rework: false },
    { at: at(5), from: "qa", to: "development", rework: true },
    { at: at(8), from: "development", to: "qa", rework: false },
    { at: at(9), from: "qa", to: "internal_review", rework: false },
    { at: at(13), from: "internal_review", to: "done", rework: false },
  ],
};
const untouched: InsightPage = { createdAt: at(0), stage: "design", moves: [] };

describe("projectInsights", () => {
  it("measures cycle time, stage time, rework and first-pass QA from stage moves", () => {
    const i = projectInsights([clean, reworked, untouched], [], [], now);
    expect(i.pages).toEqual({ total: 3, done: 2 });
    expect(i.cycleDays).toEqual({ value: 10, n: 2 });
    // dev: clean 3d; reworked 3d + 3d = 6d → median 4.5
    expect(i.stageDays.development).toEqual({ value: 4.5, n: 2 });
    expect(i.stageDays.qa).toEqual({ value: 1.5, n: 2 });
    // The untouched page never moved: not in the rework denominator.
    expect(i.reworkRate).toEqual({ value: 0.5, n: 1, of: 2 });
    expect(i.firstPassQa).toEqual({ value: 0.5, n: 1, of: 2 });
  });

  it("reports no data instead of zero when nothing has happened", () => {
    const i = projectInsights([untouched], [], [], now);
    expect(i.cycleDays).toEqual({ value: null, n: 0 });
    expect(i.reworkRate.value).toBeNull();
    expect(i.firstPassQa.value).toBeNull();
    expect(i.clientTurnaroundHours.value).toBeNull();
    expect(i.firstTimeApproval.value).toBeNull();
    expect(i.estimateAccuracy.value).toBeNull();
    expect(formatPercent(i.reworkRate)).toBe("—");
  });

  it("measures client turnaround and first-time approval per page", () => {
    const i = projectInsights(
      [],
      [
        // Page A: changes requested after 24h, then approved after 12h.
        { pageId: "a", sharedAt: at(1), decidedAt: at(2), status: "changes_requested" },
        { pageId: "a", sharedAt: at(3), decidedAt: at(3.5), status: "approved" },
        // Page B: approved first time after 48h.
        { pageId: "b", sharedAt: at(1), decidedAt: at(3), status: "approved" },
        // Superseded and still-open reviews aren't decisions.
        { pageId: "c", sharedAt: at(1), decidedAt: null, status: "superseded" },
        { pageId: "d", sharedAt: at(50), decidedAt: null, status: "open" },
      ],
      [],
      now,
    );
    expect(i.clientTurnaroundHours).toEqual({ value: 24, n: 3 });
    expect(i.firstTimeApproval).toEqual({ value: 0.5, n: 1, of: 2 });
    expect(i.clientWaiting).toEqual({ count: 1, oldestDays: 10 });
  });

  it("compares tracked with estimated hours on finished change requests", () => {
    const i = projectInsights(
      [],
      [],
      [
        {
          status: "done",
          estimateMinutes: 60,
          actualMinutes: 90,
          billable: true,
          scheduleImpactDays: 1,
        },
        {
          status: "done",
          estimateMinutes: 120,
          actualMinutes: 120,
          billable: true,
          scheduleImpactDays: 0,
        },
        {
          status: "authorized",
          estimateMinutes: 60,
          actualMinutes: 10,
          billable: true,
          scheduleImpactDays: 0,
        },
        {
          status: "done",
          estimateMinutes: 0,
          actualMinutes: 30,
          billable: false,
          scheduleImpactDays: 0,
        },
      ],
      now,
    );
    // Ratios 1.5 and 1.0 (zero estimates and unfinished requests excluded) → median 1.25.
    expect(i.estimateAccuracy).toEqual({ value: 1.25, n: 2 });
    expect(i.changes.billableEstimateMin).toBe(240);
  });
});

describe("helpers", () => {
  it("median and formatting", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(formatDays(null)).toBe("—");
    expect(formatDays(0.5)).toBe("12 h");
    expect(formatDays(3.44)).toBe("3.4 d");
    expect(formatDays(12.6)).toBe("13 d");
    expect(formatPercent({ value: 0.666, n: 2, of: 3 })).toBe("67%");
  });
});
