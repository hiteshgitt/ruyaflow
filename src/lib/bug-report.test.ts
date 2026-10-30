import { describe, expect, it } from "vitest";
import {
  type ReportBug,
  type ReportEvent,
  buildBugReport,
  formatHours,
  formatRatio,
  ratio,
} from "./bug-report";

const t = (h: number) => new Date(Date.UTC(2026, 0, 1) + h * 3_600_000);
const bug = (id: string, over: Partial<ReportBug> = {}): ReportBug => ({
  id,
  severity: "minor",
  status: "open",
  assigneeId: "dev",
  reportedById: "qa",
  createdAt: t(0),
  ...over,
});
const move = (defectId: string, to: string, actorId: string, at: number): ReportEvent => ({
  defectId,
  action: "defect.status",
  actorId,
  before: null,
  after: { status: to },
  createdAt: t(at),
});

describe("buildBugReport", () => {
  it("credits fixes to the developer and blames reopens on the last fixer", () => {
    const r = buildBugReport(
      [bug("a", { status: "closed" }), bug("b", { status: "fixed", severity: "critical" })],
      [
        move("a", "fixed", "dev", 4),
        move("a", "reopened", "qa", 6),
        move("a", "fixed", "dev", 8),
        move("a", "closed", "qa", 9),
        move("b", "fixed", "dev", 2),
      ],
    );
    const dev = r.developers.find((d) => d.userId === "dev");
    expect(dev?.fixed).toBe(3);
    expect(dev?.reopenedAfterFix).toEqual(ratio(1, 3));
    // a: 4h, then 2h after the reopen; b: 2h
    expect(dev?.avgHoursToFix).toBeCloseTo((4 + 2 + 2) / 3);
    expect(dev?.assignedNow).toBe(2);
    expect(dev?.stillToFix).toBe(0);

    const qa = r.qa.find((q) => q.userId === "qa");
    expect(qa).toMatchObject({
      reported: 2,
      reportedBlocking: 1,
      verifiedClosed: 1,
      sentBack: 1,
      awaitingRetest: 1,
    });
    expect(qa?.avgHoursToRetest).toBeCloseTo((2 + 1) / 2);
    expect(r.totals).toMatchObject({ bugs: 2, closed: 1, awaitingRetest: 1, blockingOpen: 1 });
  });

  it("says 'not enough data' instead of 0% when nothing was fixed", () => {
    const r = buildBugReport([bug("a")], []);
    const dev = r.developers[0];
    expect(dev?.reopenedAfterFix.value).toBeNull();
    expect(dev?.avgHoursToFix).toBeNull();
    expect(formatRatio(ratio(0, 0))).toBe("Not enough data");
    expect(formatHours(null)).toBe("Not enough data");
  });

  it("counts won't-fix decisions and ignores non-status events", () => {
    const r = buildBugReport(
      [bug("a", { status: "wont_fix" })],
      [
        {
          defectId: "a",
          action: "defect.assign",
          actorId: "pm",
          before: null,
          after: { assigneeId: "dev" },
          createdAt: t(1),
        },
        move("a", "wont_fix", "qa", 3),
      ],
    );
    expect(r.qa[0]?.wontFix).toBe(1);
    expect(r.totals.wontFix).toBe(1);
    expect(r.developers[0]?.fixed).toBe(0);
  });

  it("formats durations and ratios", () => {
    expect(formatHours(0.25)).toBe("15 min");
    expect(formatHours(5)).toBe("5.0 h");
    expect(formatHours(72)).toBe("3.0 days");
    expect(formatRatio(ratio(1, 4))).toBe("25% (1 of 4)");
  });
});
