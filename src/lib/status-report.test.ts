import { describe, expect, it } from "vitest";
import { type ReportInput, buildStatusReport, isWeekStart, weekStartOf } from "./status-report";

const at = (s: string) => new Date(`${s}Z`);

const base: ReportInput = {
  weekStart: "2026-12-07",
  pages: [
    { id: "a", key: "PG-001", name: "Home", stage: "done", dueDate: "2026-12-10" },
    { id: "b", key: "PG-002", name: "Pricing", stage: "qa", dueDate: "2026-12-05" },
    { id: "c", key: "PG-003", name: "About", stage: "development", dueDate: "2026-12-16" },
    { id: "d", key: "PG-004", name: "Blog", stage: "design", dueDate: null },
  ],
  moves: [
    { pageId: "a", at: at("2026-12-09T10:00:00"), to: "done", rework: false },
    { pageId: "b", at: at("2026-12-08T10:00:00"), to: "qa", rework: false },
    { pageId: "c", at: at("2026-12-08T11:00:00"), to: "development", rework: true },
    { pageId: "c", at: at("2026-12-01T11:00:00"), to: "qa", rework: false },
  ],
  reviews: [
    {
      pageId: "a",
      status: "approved",
      sharedAt: at("2026-12-07T09:00:00"),
      decidedAt: at("2026-12-08T09:00:00"),
    },
    { pageId: "b", status: "open", sharedAt: at("2026-12-09T09:00:00"), decidedAt: null },
    { pageId: "c", status: "superseded", sharedAt: at("2026-12-02T09:00:00"), decidedAt: null },
  ],
  bugs: [
    { severity: "critical", createdAt: at("2026-12-08T00:00:00"), closedAt: null, open: true },
    {
      severity: "minor",
      createdAt: at("2026-12-01T00:00:00"),
      closedAt: at("2026-12-10T00:00:00"),
      open: false,
    },
    { severity: "minor", createdAt: at("2026-12-09T00:00:00"), closedAt: null, open: true },
  ],
  changes: [
    {
      key: "CR-001",
      title: "Annual plans",
      status: "authorized",
      createdAt: at("2026-12-08T00:00:00"),
      decidedAt: at("2026-12-09T00:00:00"),
      completedAt: null,
      estimateMinutes: 90,
      billable: true,
    },
    {
      key: "CR-000",
      title: "Old",
      status: "done",
      createdAt: at("2026-11-20T00:00:00"),
      decidedAt: at("2026-11-21T00:00:00"),
      completedAt: at("2026-12-08T00:00:00"),
      estimateMinutes: 60,
      billable: true,
    },
  ],
  blockedPageIds: ["c", "c"],
  checks: [
    { passed: 15, total: 17 },
    { passed: 0, total: 0 },
  ],
};

describe("buildStatusReport", () => {
  it("summarises the week from recorded events", () => {
    const r = buildStatusReport(base, at("2026-12-20T00:00:00"));
    expect(r.period).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(r.progress).toMatchObject({
      total: 4,
      done: 1,
      finishedThisWeek: [{ key: "PG-001", name: "Home" }],
      movedForward: 2,
    });
    expect(r.progress.byStage).toEqual({
      design: 1,
      development: 1,
      qa: 1,
      internal_review: 0,
      done: 1,
    });
    // Waiting days are counted to the end of the reported week, not today.
    expect(r.waitingOnClient).toEqual([
      { key: "PG-002", name: "Pricing", sharedOn: "2026-12-09", days: 4 },
    ]);
    expect(r.clientDecisions).toEqual([
      { key: "PG-001", name: "Home", decision: "approved", on: "2026-12-08" },
    ]);
    expect(r.quality).toEqual({
      reported: 2,
      resolved: 1,
      openSevere: 1,
      openOther: 1,
      checks: { passed: 15, total: 17 },
    });
    expect(r.changes).toEqual({
      logged: [{ key: "CR-001", title: "Annual plans", status: "authorized" }],
      agreedThisWeek: 1,
      agreedBillableHours: 1.5,
    });
    expect(r.ahead.dueNextWeek.map((p) => p.key)).toEqual(["PG-003"]);
    expect(r.ahead.overdue.map((p) => p.key)).toEqual(["PG-002"]);
    expect(r.ahead.blocked).toBe(1);
  });

  it("says nothing ran instead of reporting zero checks", () => {
    const r = buildStatusReport(
      { ...base, checks: [{ passed: 0, total: 0 }], changes: [] },
      at("2026-12-20T00:00:00"),
    );
    expect(r.quality.checks).toBeNull();
    expect(r.changes.agreedBillableHours).toBeNull();
  });
});

describe("week helpers", () => {
  it("finds the Monday of a week and validates week starts", () => {
    expect(weekStartOf(at("2026-12-13T23:00:00"))).toBe("2026-12-07");
    expect(weekStartOf(at("2026-12-07T00:00:00"))).toBe("2026-12-07");
    expect(isWeekStart("2026-12-07")).toBe(true);
    expect(isWeekStart("2026-12-08")).toBe(false);
    expect(isWeekStart("nonsense")).toBe(false);
  });
});
