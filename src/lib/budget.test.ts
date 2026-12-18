import { describe, expect, it } from "vitest";
import {
  type TimeEntry,
  alertPeriod,
  alertToSend,
  budgetSummary,
  formatHours,
  stateFor,
} from "./budget";

const H = 3_600_000;
const e = (at: string, hours: number, extra: Partial<TimeEntry> = {}): TimeEntry => ({
  at: new Date(`${at}T10:00:00Z`),
  ms: hours * H,
  verifiedMs: 0,
  source: "timer",
  personId: "u1",
  personName: "Asha",
  pageId: "p1",
  pageLabel: "PG-001 Home",
  ...extra,
});

describe("budgetSummary", () => {
  const now = new Date("2026-12-16T12:00:00Z");

  it("counts only this month for a retainer and forecasts the month end", () => {
    const s = budgetSummary(
      { kind: "retainer", minutes: 20 * 60, alertPercent: 80 },
      [
        e("2026-12-02", 6, { verifiedMs: 5 * H }),
        e("2026-12-10", 2, { source: "manual", personId: "u2", personName: "Ben" }),
        e("2026-12-11", 1, { source: "imported", pageId: null }),
        e("2026-11-20", 25),
      ],
      now,
    );
    expect(s.period).toMatchObject({ label: "December 2026", start: "2026-12-01" });
    expect(s.used).toEqual({ ms: 9 * H, verifiedMs: 5 * H, manualMs: 2 * H, importedMs: 1 * H });
    expect(s.remainingMs).toBe(11 * H);
    expect(s.state).toBe("on_track");
    // 9 h in 15.5 days → about 18 h over 31 days.
    expect(Math.round((s.forecastMs ?? 0) / H)).toBe(18);
    expect(s.months.map((m) => [m.month, m.ms / H, m.overBudget])).toEqual([
      ["2026-07", 0, false],
      ["2026-08", 0, false],
      ["2026-09", 0, false],
      ["2026-10", 0, false],
      ["2026-11", 25, true],
      ["2026-12", 9, false],
    ]);
    expect(s.byPerson.map((p) => [p.label, p.ms / H])).toEqual([
      ["Asha", 7],
      ["Ben", 2],
    ]);
    expect(s.byPage).toEqual([{ id: "p1", label: "PG-001 Home", ms: 8 * H }]);
  });

  it("uses all time for a fixed budget and flags near-limit and over", () => {
    const entries = [e("2026-10-01", 30), e("2026-12-01", 12)];
    const near = budgetSummary({ kind: "fixed", minutes: 50 * 60, alertPercent: 80 }, entries, now);
    expect(near.state).toBe("near_limit");
    expect(near.forecastMs).toBeNull();
    expect(near.months.map((m) => m.month)).toEqual(["2026-10", "2026-12"]);
    const over = budgetSummary({ kind: "fixed", minutes: 40 * 60, alertPercent: 80 }, entries, now);
    expect(over.state).toBe("over");
    expect(over.remainingMs).toBe(-2 * H);
  });

  it("reports usage without a budget, and no forecast early in the month", () => {
    const s = budgetSummary(null, [e("2026-12-01", 3)], new Date("2026-12-02T00:00:00Z"));
    expect(s.state).toBe("no_budget");
    expect(s.usedRatio).toBeNull();
    expect(s.used.ms).toBe(3 * H);
    const early = budgetSummary(
      { kind: "retainer", minutes: 600, alertPercent: 80 },
      [e("2026-12-01", 3)],
      new Date("2026-12-02T00:00:00Z"),
    );
    expect(early.forecastMs).toBeNull();
  });
});

describe("helpers", () => {
  it("formats hours and picks states", () => {
    expect(formatHours(9_000_000)).toBe("2.5 h");
    expect(stateFor(0, 0, 80)).toBe("no_budget");
    expect(stateFor(80 * H, 100 * H, 80)).toBe("near_limit");
  });
});

describe("budget alerts", () => {
  it("sends each level once per period, and re-arms in a new month", () => {
    const none = { level: null, period: null };
    expect(alertToSend("on_track", "2026-12", none)).toBeNull();
    expect(alertToSend("near_limit", "2026-12", none)).toBe("near_limit");
    expect(
      alertToSend("near_limit", "2026-12", { level: "near_limit", period: "2026-12" }),
    ).toBeNull();
    expect(alertToSend("over", "2026-12", { level: "near_limit", period: "2026-12" })).toBe("over");
    expect(alertToSend("near_limit", "2026-12", { level: "over", period: "2026-12" })).toBeNull();
    expect(alertToSend("near_limit", "2027-01", { level: "over", period: "2026-12" })).toBe(
      "near_limit",
    );
    expect(alertPeriod("retainer", new Date("2026-12-16T00:00:00Z"))).toBe("2026-12");
    expect(alertPeriod("fixed", new Date())).toBe("all");
  });
});
