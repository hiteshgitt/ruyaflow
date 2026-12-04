import { describe, expect, it } from "vitest";
import {
  type TimeSessionRow,
  csvCell,
  minutes,
  timeReportCsv,
  totalsByPage,
  totalsByPerson,
} from "./time-report";

const MIN = 60_000;
const t0 = new Date("2026-12-04T05:00:00Z");

function row(over: Partial<TimeSessionRow>): TimeSessionRow {
  return {
    project: "Manav Rachna Sports",
    pageKey: "PG-001",
    pageName: "Home",
    pageStage: "qa",
    kind: "stage",
    item: "QA testing work",
    person: "Swapnil",
    personEmail: "swapnil@example.com",
    startedAt: t0,
    endedAt: new Date(t0.getTime() + 30 * MIN),
    endReason: "pause",
    clockedMs: 30 * MIN,
    verifiedMs: 25 * MIN,
    activityChecked: "system",
    manual: false,
    adjusted: false,
    adjustReason: null,
    adjustedBy: null,
    ...over,
  };
}

describe("time report totals", () => {
  const rows = [
    row({}),
    row({ kind: "bug", item: "BUG-001 Menu", clockedMs: 10 * MIN, verifiedMs: null }),
    row({ pageKey: "PG-002", pageName: "Badminton", endedAt: null, endReason: null }),
    row({
      person: "Hitesh",
      personEmail: "h@example.com",
      kind: "task",
      manual: true,
      verifiedMs: null,
    }),
    row({ endReason: "idle", adjusted: true, adjustReason: "Forgot to pause" }),
  ];

  it("totals by page split verified, unverified and no data, and kinds", () => {
    const home = totalsByPage(rows).find((p) => p.pageKey === "PG-001");
    expect(home?.sessions).toBe(4);
    expect(home?.clockedMs).toBe(100 * MIN);
    expect(home?.verifiedMs).toBe(50 * MIN);
    expect(home?.unverifiedMs).toBe(10 * MIN);
    expect(home?.noDataMs).toBe(40 * MIN);
    expect(home?.bugMs).toBe(10 * MIN);
    expect(home?.taskMs).toBe(30 * MIN);
    expect(home?.people).toBe("Hitesh, Swapnil");
    expect(home?.manualSessions).toBe(1);
    expect(home?.idleStops).toBe(1);
    expect(home?.adjustedSessions).toBe(1);
  });

  it("totals by person per project, and counts running timers", () => {
    const swapnil = totalsByPerson(rows).find((p) => p.person === "Swapnil");
    expect(swapnil?.sessions).toBe(4);
    expect(swapnil?.running).toBe(1);
  });
});

describe("CSV", () => {
  it("rounds to tenths of a minute and leaves no data empty", () => {
    expect(minutes(90_000)).toBe("1.5");
    expect(minutes(null)).toBe("");
  });

  it("quotes and neutralises formulas", () => {
    expect(csvCell('Fix "hero", mobile')).toBe('"Fix ""hero"", mobile"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell(-1)).toBe("-1");
    expect(csvCell(true)).toBe("yes");
  });

  it("writes a session row with running and no-data states", () => {
    const csv = timeReportCsv("sessions", [
      row({ endedAt: null, endReason: null, verifiedMs: null }),
    ]);
    const [header, line] = csv.replace("﻿", "").trim().split("\r\n");
    expect(header?.startsWith("Project,Page ID,Page,Type,Work,Person")).toBe(true);
    expect(line).toContain(",running,Running now,30.0,no data,Computer,no,no,,");
  });
});
