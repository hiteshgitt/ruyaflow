import { describe, expect, it } from "vitest";
import {
  type ImportedTimeRow,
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

describe("imported hours in exports", () => {
  const past: ImportedTimeRow = {
    project: "Manav Rachna Sports",
    pageKey: "PG-001",
    pageName: "Home",
    pageStage: "done",
    person: "Swapnil",
    personEmail: "swapnil@example.com",
    role: "qa",
    minutes: 90,
    startedOn: "2025-03-01",
    finishedOn: "2025-03-20",
    source: "csv",
  };
  const lines = (csv: string) => csv.replace("\uFEFF", "").trim().split("\r\n");

  it("adds a separate column and never touches clocked or verified", () => {
    const [header, home] = lines(timeReportCsv("pages", [row({})], [past]));
    expect(header?.endsWith(",Imported from past records (min)")).toBe(true);
    expect(home).toContain(",30.0,25.0,");
    expect(home?.endsWith(",90.0")).toBe(true);
  });

  it("gives pages and people known only from past records their own row", () => {
    const other = {
      ...past,
      pageKey: "PG-009",
      pageName: "Old blog",
      person: "Ex Dev",
      personEmail: null,
    };
    const pages = lines(timeReportCsv("pages", [row({})], [past, other]));
    expect(
      pages.some((l) => l.startsWith("Manav Rachna Sports,PG-009,Old blog,done,Ex Dev,0,")),
    ).toBe(true);
    const people = lines(timeReportCsv("people", [], [other]));
    expect(people[1]).toBe(
      "Manav Rachna Sports,Ex Dev,,0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0,0,0,0,90.0",
    );
  });

  it("lists imported records as their own rows in the session view", () => {
    const [, , imported] = lines(timeReportCsv("sessions", [row({})], [past]));
    expect(imported).toBe(
      "Manav Rachna Sports,PG-001,Home,Imported,qa,Swapnil,swapnil@example.com,2025-03-01,2025-03-20,Past records (csv),,,None,no,no,,,90.0",
    );
  });
});
