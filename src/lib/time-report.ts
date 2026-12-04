/**
 * Time reports: one row per timer session, plus totals by page and by person. Pure functions
 * shared by the CSV export; minutes are rounded only at the very end.
 */

export type TimeSessionRow = {
  project: string;
  pageKey: string;
  pageName: string;
  pageStage: string;
  kind: "task" | "bug" | "stage";
  /** Task title, "BUG-003 Title", or "QA testing work". */
  item: string;
  person: string;
  personEmail: string;
  startedAt: Date;
  endedAt: Date | null;
  endReason: string | null;
  clockedMs: number;
  /** Null = no activity data (never checked, or added by hand). */
  verifiedMs: number | null;
  activityChecked: "tab" | "system" | null;
  manual: boolean;
  adjusted: boolean;
  adjustReason: string | null;
  adjustedBy: string | null;
};

export type TimeTotals = {
  sessions: number;
  clockedMs: number;
  verifiedMs: number;
  /** Clocked with activity data but not backed by it. */
  unverifiedMs: number;
  noDataMs: number;
  taskMs: number;
  bugMs: number;
  pageWorkMs: number;
  manualSessions: number;
  adjustedSessions: number;
  idleStops: number;
  running: number;
};

function empty(): TimeTotals {
  return {
    sessions: 0,
    clockedMs: 0,
    verifiedMs: 0,
    unverifiedMs: 0,
    noDataMs: 0,
    taskMs: 0,
    bugMs: 0,
    pageWorkMs: 0,
    manualSessions: 0,
    adjustedSessions: 0,
    idleStops: 0,
    running: 0,
  };
}

function add(t: TimeTotals, r: TimeSessionRow) {
  t.sessions += 1;
  t.clockedMs += r.clockedMs;
  if (r.verifiedMs === null) t.noDataMs += r.clockedMs;
  else {
    const v = Math.min(r.verifiedMs, r.clockedMs);
    t.verifiedMs += v;
    t.unverifiedMs += r.clockedMs - v;
  }
  if (r.kind === "task") t.taskMs += r.clockedMs;
  else if (r.kind === "bug") t.bugMs += r.clockedMs;
  else t.pageWorkMs += r.clockedMs;
  if (r.manual) t.manualSessions += 1;
  if (r.adjusted) t.adjustedSessions += 1;
  if (r.endReason === "idle") t.idleStops += 1;
  if (r.endedAt === null) t.running += 1;
}

function group<K extends string>(
  rows: TimeSessionRow[],
  keyOf: (r: TimeSessionRow) => K,
): Map<K, { first: TimeSessionRow; totals: TimeTotals; people: Set<string> }> {
  const out = new Map<K, { first: TimeSessionRow; totals: TimeTotals; people: Set<string> }>();
  for (const r of rows) {
    const k = keyOf(r);
    let g = out.get(k);
    if (!g) {
      g = { first: r, totals: empty(), people: new Set() };
      out.set(k, g);
    }
    add(g.totals, r);
    g.people.add(r.person);
  }
  return out;
}

export function totalsByPage(rows: TimeSessionRow[]) {
  return [...group(rows, (r) => `${r.project}\u0000${r.pageKey}`).values()].map((g) => ({
    project: g.first.project,
    pageKey: g.first.pageKey,
    pageName: g.first.pageName,
    pageStage: g.first.pageStage,
    people: [...g.people].sort().join(", "),
    ...g.totals,
  }));
}

export function totalsByPerson(rows: TimeSessionRow[]) {
  return [...group(rows, (r) => `${r.project}\u0000${r.personEmail}`).values()]
    .map((g) => ({
      project: g.first.project,
      person: g.first.person,
      personEmail: g.first.personEmail,
      ...g.totals,
    }))
    .sort((a, b) => a.project.localeCompare(b.project) || a.person.localeCompare(b.person));
}

/** Minutes with one decimal, so spreadsheets can sum them. */
export function minutes(ms: number | null): string {
  if (ms === null) return "";
  return (Math.round(ms / 6_000) / 10).toFixed(1);
}

/**
 * One CSV cell. Quotes when needed, and neutralises spreadsheet formulas (a cell starting with
 * = + - @ or a control character is prefixed with an apostrophe) so an exported task title can't
 * run in Excel.
 */
export function csvCell(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = typeof v === "boolean" ? (v ? "yes" : "no") : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: (string | number | boolean | null)[][]): string {
  // BOM so Excel opens UTF-8 names correctly.
  return `﻿${[header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

const KIND_LABEL = { task: "Task", bug: "Bug", stage: "Page work" } as const;
const END_LABEL: Record<string, string> = {
  pause: "Paused",
  switch: "Switched to other work",
  done: "Work moved on",
  reassign: "Reassigned",
  idle: "Stopped: no activity",
};

export type ReportView = "sessions" | "pages" | "people";

/** The CSV for one view. Times are ISO-8601 UTC so any spreadsheet reads them. */
export function timeReportCsv(view: ReportView, rows: TimeSessionRow[]): string {
  const totalsHeader = [
    "Sessions",
    "Clocked (min)",
    "Verified (min)",
    "Unverified (min)",
    "No activity data (min)",
    "Tasks (min)",
    "Bugs (min)",
    "Page work (min)",
    "Added manually",
    "Adjusted",
    "Stopped: no activity",
    "Running now",
  ];
  const totalsCells = (t: TimeTotals) => [
    t.sessions,
    minutes(t.clockedMs),
    minutes(t.verifiedMs),
    minutes(t.unverifiedMs),
    minutes(t.noDataMs),
    minutes(t.taskMs),
    minutes(t.bugMs),
    minutes(t.pageWorkMs),
    t.manualSessions,
    t.adjustedSessions,
    t.idleStops,
    t.running,
  ];

  if (view === "pages")
    return toCsv(
      ["Project", "Page ID", "Page", "Stage now", "People", ...totalsHeader],
      totalsByPage(rows).map((p) => [
        p.project,
        p.pageKey,
        p.pageName,
        p.pageStage,
        p.people,
        ...totalsCells(p),
      ]),
    );
  if (view === "people")
    return toCsv(
      ["Project", "Person", "Email", ...totalsHeader],
      totalsByPerson(rows).map((p) => [p.project, p.person, p.personEmail, ...totalsCells(p)]),
    );
  return toCsv(
    [
      "Project",
      "Page ID",
      "Page",
      "Type",
      "Work",
      "Person",
      "Email",
      "Started (UTC)",
      "Ended (UTC)",
      "How it ended",
      "Clocked (min)",
      "Verified (min)",
      "Activity check",
      "Added manually",
      "Adjusted",
      "Adjust reason",
      "Adjusted by",
    ],
    rows.map((r) => [
      r.project,
      r.pageKey,
      r.pageName,
      KIND_LABEL[r.kind],
      r.item,
      r.person,
      r.personEmail,
      r.startedAt.toISOString(),
      r.endedAt ? r.endedAt.toISOString() : "running",
      r.endedAt ? (END_LABEL[r.endReason ?? ""] ?? r.endReason ?? "") : "Running now",
      minutes(r.clockedMs),
      r.verifiedMs === null ? "no data" : minutes(Math.min(r.verifiedMs, r.clockedMs)),
      r.activityChecked === "system"
        ? "Computer"
        : r.activityChecked === "tab"
          ? "RuyaFlow tab only"
          : "None",
      r.manual,
      r.adjusted,
      r.adjustReason,
      r.adjustedBy,
    ]),
  );
}
