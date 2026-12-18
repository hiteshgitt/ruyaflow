import type { Stage } from "@/server/db/schema/enums";

/**
 * Weekly client status report, built only from recorded events. Client-safe by construction: it
 * carries page names, counts and client-facing items — never internal notes, bug details or who
 * on the team did what.
 */

const DAY_MS = 86_400_000;
const STAGES: Stage[] = ["design", "development", "qa", "internal_review", "done"];

/** Monday (UTC) of the week containing `d`, as YYYY-MM-DD. */
export function weekStartOf(d: Date): string {
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * DAY_MS,
  );
  return monday.toISOString().slice(0, 10);
}

export function isWeekStart(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && weekStartOf(d) === s;
}

export const addDays = (day: string, n: number) =>
  new Date(new Date(`${day}T00:00:00Z`).getTime() + n * DAY_MS).toISOString().slice(0, 10);

export type ReportInput = {
  weekStart: string;
  pages: { id: string; key: string; name: string; stage: Stage; dueDate: string | null }[];
  moves: { pageId: string; at: Date; to: Stage; rework: boolean }[];
  reviews: {
    pageId: string;
    status: "open" | "approved" | "changes_requested" | "superseded" | "withdrawn";
    sharedAt: Date;
    decidedAt: Date | null;
  }[];
  bugs: { severity: string; createdAt: Date; closedAt: Date | null; open: boolean }[];
  changes: {
    key: string;
    title: string;
    status: "open" | "authorized" | "rejected" | "done";
    createdAt: Date;
    decidedAt: Date | null;
    completedAt: Date | null;
    estimateMinutes: number | null;
    billable: boolean;
  }[];
  /** Pages with an open mandatory blocker. Count only: the reasons are internal. */
  blockedPageIds: string[];
  /** Latest automated check run per page on its current build. */
  checks: { passed: number; total: number }[];
};

type PageRef = { key: string; name: string };

export type StatusReport = {
  period: { start: string; end: string };
  progress: {
    total: number;
    done: number;
    byStage: Record<Stage, number>;
    finishedThisWeek: PageRef[];
    movedForward: number;
  };
  waitingOnClient: (PageRef & { sharedOn: string; days: number })[];
  clientDecisions: (PageRef & { decision: "approved" | "changes_requested"; on: string })[];
  quality: {
    reported: number;
    resolved: number;
    openSevere: number;
    openOther: number;
    /** Automated checks on staging, summed over pages with a run. Null when nothing ran. */
    checks: { passed: number; total: number } | null;
  };
  changes: {
    logged: { key: string; title: string; status: string }[];
    agreedThisWeek: number;
    /** Estimated hours of billable change requests agreed this week. Null = none estimated. */
    agreedBillableHours: number | null;
  };
  ahead: {
    dueNextWeek: (PageRef & { due: string; stage: Stage })[];
    overdue: (PageRef & { due: string; stage: Stage })[];
    blocked: number;
  };
};

export function buildStatusReport(input: ReportInput, now: Date): StatusReport {
  const start = new Date(`${input.weekStart}T00:00:00Z`);
  const end = new Date(start.getTime() + 7 * DAY_MS);
  const inWeek = (d: Date | null) => !!d && d >= start && d < end;
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const byId = new Map(input.pages.map((p) => [p.id, p]));
  const ref = (id: string): PageRef | null => {
    const p = byId.get(id);
    return p ? { key: p.key, name: p.name } : null;
  };

  const byStage = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  for (const p of input.pages) byStage[p.stage] += 1;

  const weekMoves = input.moves.filter((m) => inWeek(m.at));
  const finished = new Map<string, PageRef>();
  for (const m of weekMoves)
    if (m.to === "done" && byId.get(m.pageId)?.stage === "done") {
      const r = ref(m.pageId);
      if (r) finished.set(m.pageId, r);
    }

  // The report describes the week as of its end (or now, for the current week).
  const asOf = now < end ? now : end;
  const waitingOnClient = input.reviews
    .filter((r) => r.status === "open" && r.sharedAt < end)
    .flatMap((r) => {
      const p = ref(r.pageId);
      return p
        ? [
            {
              ...p,
              sharedOn: day(r.sharedAt),
              days: Math.max(0, Math.floor((asOf.getTime() - r.sharedAt.getTime()) / DAY_MS)),
            },
          ]
        : [];
    })
    .sort((a, b) => b.days - a.days);

  const clientDecisions = input.reviews
    .filter(
      (r): r is typeof r & { decidedAt: Date; status: "approved" | "changes_requested" } =>
        inWeek(r.decidedAt) && (r.status === "approved" || r.status === "changes_requested"),
    )
    .flatMap((r) => {
      const p = ref(r.pageId);
      return p ? [{ ...p, decision: r.status, on: day(r.decidedAt) }] : [];
    })
    .sort((a, b) => a.on.localeCompare(b.on));

  const open = input.bugs.filter((b) => b.open);
  const checks = input.checks.reduce<{ passed: number; total: number } | null>(
    (acc, c) =>
      c.total > 0
        ? { passed: (acc?.passed ?? 0) + c.passed, total: (acc?.total ?? 0) + c.total }
        : acc,
    null,
  );

  const agreed = input.changes.filter(
    (c) => inWeek(c.decidedAt) && (c.status === "authorized" || c.status === "done"),
  );
  const billable = agreed.filter((c) => c.billable && c.estimateMinutes !== null);

  const endDay = day(end);
  const nextEnd = addDays(endDay, 7);
  const todayOrEnd = day(asOf);
  const notDone = input.pages.filter((p) => p.stage !== "done" && p.dueDate);
  const toDue = (p: (typeof input.pages)[number]) => ({
    key: p.key,
    name: p.name,
    due: p.dueDate ?? "",
    stage: p.stage,
  });

  return {
    period: { start: input.weekStart, end: addDays(input.weekStart, 6) },
    progress: {
      total: input.pages.length,
      done: byStage.done,
      byStage,
      finishedThisWeek: [...finished.values()].sort((a, b) => a.key.localeCompare(b.key)),
      movedForward: weekMoves.filter((m) => !m.rework).length,
    },
    waitingOnClient,
    clientDecisions,
    quality: {
      reported: input.bugs.filter((b) => inWeek(b.createdAt)).length,
      resolved: input.bugs.filter((b) => inWeek(b.closedAt)).length,
      openSevere: open.filter((b) => b.severity === "critical" || b.severity === "major").length,
      openOther: open.filter((b) => b.severity !== "critical" && b.severity !== "major").length,
      checks,
    },
    changes: {
      logged: input.changes
        .filter((c) => inWeek(c.createdAt))
        .map((c) => ({ key: c.key, title: c.title, status: c.status })),
      agreedThisWeek: agreed.length,
      agreedBillableHours:
        billable.length === 0
          ? null
          : Math.round((billable.reduce((n, c) => n + (c.estimateMinutes ?? 0), 0) / 60) * 10) / 10,
    },
    ahead: {
      dueNextWeek: notDone
        .filter((p) => (p.dueDate ?? "") >= endDay && (p.dueDate ?? "") < nextEnd)
        .map(toDue)
        .sort((a, b) => a.due.localeCompare(b.due)),
      overdue: notDone
        .filter((p) => (p.dueDate ?? "") < todayOrEnd)
        .map(toDue)
        .sort((a, b) => a.due.localeCompare(b.due)),
      blocked: new Set(input.blockedPageIds).size,
    },
  };
}
