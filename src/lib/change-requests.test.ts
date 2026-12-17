import { describe, expect, it } from "vitest";
import { crChip, crDecisionProblem, crTotals, formatMinutes, parseHours } from "./change-requests";

describe("change request decisions", () => {
  const est = { estimateMinutes: 120, pageCount: 1 };
  it("only allows open → authorized/rejected and authorized → done", () => {
    expect(crDecisionProblem("open", "authorized", est)).toBeNull();
    expect(crDecisionProblem("open", "rejected", { ...est, reason: "Out of budget" })).toBeNull();
    expect(crDecisionProblem("authorized", "done", est)).toBeNull();
    expect(crDecisionProblem("open", "done", est)).toBe("not_allowed");
    expect(crDecisionProblem("rejected", "authorized", est)).toBe("not_allowed");
    expect(crDecisionProblem("done", "open", est)).toBe("not_allowed");
  });

  it("needs an estimate and a page to authorize, and a reason to reject", () => {
    expect(crDecisionProblem("open", "authorized", { estimateMinutes: null, pageCount: 1 })).toBe(
      "needs_estimate",
    );
    expect(crDecisionProblem("open", "authorized", { estimateMinutes: 0, pageCount: 0 })).toBe(
      "needs_pages",
    );
    expect(crDecisionProblem("open", "rejected", { ...est, reason: "  " })).toBe("needs_reason");
  });

  it("labels an unestimated request as needing an estimate, not just open", () => {
    expect(crChip({ status: "open", estimateMinutes: null })).toEqual({
      tone: "unknown",
      label: "Needs estimate",
    });
    expect(crChip({ status: "open", estimateMinutes: 30 }).label).toBe("Awaiting decision");
  });
});

describe("hours", () => {
  it("parses decimal hours, h/m forms and rejects junk", () => {
    expect(parseHours("1.5")).toBe(90);
    expect(parseHours("2h")).toBe(120);
    expect(parseHours("90m")).toBe(90);
    expect(parseHours("1h 15m")).toBe(75);
    expect(parseHours("0")).toBe(0);
    expect(parseHours("")).toBeNull();
    expect(parseHours("soon")).toBeNull();
    expect(parseHours("-2")).toBeNull();
  });

  it("formats minutes", () => {
    expect(formatMinutes(null)).toBe("—");
    expect(formatMinutes(45)).toBe("45 m");
    expect(formatMinutes(120)).toBe("2 h");
    expect(formatMinutes(135)).toBe("2 h 15 m");
  });
});

describe("crTotals", () => {
  it("counts agreed and billable work only for authorized and done requests", () => {
    const t = crTotals([
      {
        status: "open",
        estimateMinutes: null,
        actualMinutes: 0,
        billable: true,
        scheduleImpactDays: null,
      },
      {
        status: "open",
        estimateMinutes: 60,
        actualMinutes: 0,
        billable: true,
        scheduleImpactDays: 1,
      },
      {
        status: "authorized",
        estimateMinutes: 120,
        actualMinutes: 30,
        billable: true,
        scheduleImpactDays: 2,
      },
      {
        status: "done",
        estimateMinutes: 60,
        actualMinutes: 90,
        billable: false,
        scheduleImpactDays: 1,
      },
      {
        status: "rejected",
        estimateMinutes: 600,
        actualMinutes: 0,
        billable: true,
        scheduleImpactDays: 5,
      },
    ]);
    expect(t).toMatchObject({
      open: 2,
      needsEstimate: 1,
      authorized: 1,
      done: 1,
      rejected: 1,
      agreedEstimateMin: 180,
      agreedActualMin: 120,
      billableEstimateMin: 120,
      billableActualMin: 30,
      scheduleImpactDays: 3,
    });
  });
});
