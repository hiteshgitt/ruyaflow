/**
 * Project budgets: a fixed number of hours for the whole project, or a monthly retainer.
 * Usage comes only from recorded time (timers and imported records), split by how well it is
 * evidenced, never from estimates. Months are calendar months in UTC; a session counts in the
 * month it started.
 */

export const BUDGET_KINDS = ["fixed", "retainer"] as const;
export type BudgetKind = (typeof BUDGET_KINDS)[number];

export type Budget = { kind: BudgetKind; minutes: number; alertPercent: number };

export type TimeEntry = {
  at: Date;
  ms: number;
  /** Part of `ms` backed by activity heartbeats. 0 for manual and imported time. */
  verifiedMs: number;
  source: "timer" | "manual" | "imported";
  personId: string | null;
  personName: string;
  pageId: string | null;
  pageLabel: string;
};

export type BudgetState = "on_track" | "near_limit" | "over" | "no_budget";

type Usage = { ms: number; verifiedMs: number; manualMs: number; importedMs: number };
type Ranked = { id: string; label: string; ms: number };

export type BudgetSummary = {
  budget: Budget | null;
  /** The window the budget applies to: the whole project, or the current month. */
  period: { label: string; start: string | null; end: string | null };
  used: Usage;
  budgetMs: number | null;
  remainingMs: number | null;
  /** Share of the budget used, 0–∞ (can pass 1). Null without a budget. */
  usedRatio: number | null;
  state: BudgetState;
  /** Retainer only: usage at the current pace by month end. Null when too early to tell. */
  forecastMs: number | null;
  /** Retainer: the last 6 months, oldest first. Fixed: every month with time. */
  months: { month: string; ms: number; overBudget: boolean | null }[];
  byPerson: Ranked[];
  byPage: Ranked[];
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
export const monthOf = (d: Date) => d.toISOString().slice(0, 7);

function addMonths(month: string, n: number) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return monthOf(d);
}

function usage(entries: TimeEntry[]): Usage {
  const u = { ms: 0, verifiedMs: 0, manualMs: 0, importedMs: 0 };
  for (const e of entries) {
    u.ms += e.ms;
    u.verifiedMs += Math.min(e.verifiedMs, e.ms);
    if (e.source === "manual") u.manualMs += e.ms;
    if (e.source === "imported") u.importedMs += e.ms;
  }
  return u;
}

function rank(entries: TimeEntry[], key: (e: TimeEntry) => [string, string] | null): Ranked[] {
  const m = new Map<string, Ranked>();
  for (const e of entries) {
    const k = key(e);
    if (!k) continue;
    const r = m.get(k[0]) ?? { id: k[0], label: k[1], ms: 0 };
    r.ms += e.ms;
    m.set(k[0], r);
  }
  return [...m.values()].sort((a, b) => b.ms - a.ms || a.label.localeCompare(b.label));
}

export function stateFor(
  usedMs: number,
  budgetMs: number | null,
  alertPercent: number,
): BudgetState {
  if (budgetMs === null || budgetMs <= 0) return "no_budget";
  if (usedMs > budgetMs) return "over";
  if (usedMs >= (budgetMs * alertPercent) / 100) return "near_limit";
  return "on_track";
}

export function budgetSummary(
  budget: Budget | null,
  entries: TimeEntry[],
  now: Date,
): BudgetSummary {
  const retainer = budget?.kind === "retainer";
  const thisMonth = monthOf(now);
  const inPeriod = retainer ? entries.filter((e) => monthOf(e.at) === thisMonth) : entries;
  const used = usage(inPeriod);
  const budgetMs = budget ? budget.minutes * 60_000 : null;

  let forecastMs: number | null = null;
  if (retainer) {
    const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    const elapsed = now.getTime() - start;
    // Under three days in, the pace says more about one busy morning than the month.
    if (elapsed >= 3 * DAY_MS) forecastMs = Math.round((used.ms / elapsed) * (end - start));
  }

  const perMonth = new Map<string, number>();
  for (const e of entries) perMonth.set(monthOf(e.at), (perMonth.get(monthOf(e.at)) ?? 0) + e.ms);
  const months = retainer
    ? Array.from({ length: 6 }, (_, i) => addMonths(thisMonth, i - 5)).map((month) => {
        const ms = perMonth.get(month) ?? 0;
        return { month, ms, overBudget: budgetMs === null ? null : ms > budgetMs };
      })
    : [...perMonth.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, ms]) => ({ month, ms, overBudget: null }));

  return {
    budget,
    period: retainer
      ? {
          label: new Intl.DateTimeFormat("en-GB", {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          }).format(now),
          start: `${thisMonth}-01`,
          end: `${addMonths(thisMonth, 1)}-01`,
        }
      : { label: "Whole project", start: null, end: null },
    used,
    budgetMs,
    remainingMs: budgetMs === null ? null : budgetMs - used.ms,
    usedRatio: budgetMs ? used.ms / budgetMs : null,
    state: stateFor(used.ms, budgetMs, budget?.alertPercent ?? 80),
    forecastMs,
    months,
    byPerson: rank(inPeriod, (e) => [e.personId ?? `name:${e.personName}`, e.personName]),
    byPage: rank(inPeriod, (e) => (e.pageId ? [e.pageId, e.pageLabel] : null)),
  };
}

/** "12.5 h" — budgets are talked about in hours, to one decimal place. */
export function formatHours(ms: number) {
  const h = Math.round((ms / HOUR_MS) * 10) / 10;
  return `${h.toLocaleString("en-GB")} h`;
}

export type AlertLevel = "near_limit" | "over";
const RANK: Record<AlertLevel, number> = { near_limit: 1, over: 2 };

/** The window an alert belongs to: the month for a retainer, the whole project otherwise. */
export function alertPeriod(kind: BudgetKind, now: Date) {
  return kind === "retainer" ? monthOf(now) : "all";
}

/**
 * Which alert to send now, if any. Each level goes out once per period; a higher level can
 * follow a lower one ("over" after "near_limit"), never the reverse.
 */
export function alertToSend(
  state: BudgetState,
  period: string,
  sent: { level: string | null; period: string | null },
): AlertLevel | null {
  if (state !== "near_limit" && state !== "over") return null;
  const already =
    sent.period === period && (sent.level === "near_limit" || sent.level === "over")
      ? RANK[sent.level]
      : 0;
  return RANK[state] > already ? state : null;
}
