import type { Stage } from "@/server/db/schema/enums";
import { type CrTotals, crTotals } from "./change-requests";
import {
  type StageMove,
  TIMED_STAGES,
  type TimedStage,
  finishedAt,
  reworkRounds,
  spanMs,
  stageSpans,
} from "./time";

/**
 * Delivery-flow measures from recorded events only (stage moves, client reviews, change
 * requests). Every measure carries its sample size `n`; with no samples the value is null and
 * the UI says "no data yet" — never a guessed number.
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export type Sample = { value: number | null; n: number };
export type Rate = { value: number | null; n: number; of: number };

export type InsightPage = { createdAt: Date; stage: Stage; moves: StageMove[] };
export type InsightReview = {
  pageId: string;
  sharedAt: Date;
  decidedAt: Date | null;
  status: "open" | "approved" | "changes_requested" | "superseded" | "withdrawn";
};
export type InsightChange = {
  status: "open" | "authorized" | "rejected" | "done";
  estimateMinutes: number | null;
  actualMinutes: number;
  billable: boolean;
  scheduleImpactDays: number | null;
};

export type ProjectInsights = {
  pages: { total: number; done: number };
  /** Median days from a page being added to reaching done. */
  cycleDays: Sample;
  /** Median days a page spends in each stage (finished stretches only, summed per page). */
  stageDays: Record<TimedStage, Sample>;
  /** Share of pages that moved at least once and were sent back at least once. */
  reworkRate: Rate;
  /** Of pages that left QA, the share whose first exit was forward (not sent back). */
  firstPassQa: Rate;
  /** Median hours from sharing with the client to their decision. */
  clientTurnaroundHours: Sample;
  /** Of pages the client decided on, the share approved on the first decision. */
  firstTimeApproval: Rate;
  /** Reviews still waiting on the client, and the longest wait so far in days. */
  clientWaiting: { count: number; oldestDays: number | null };
  changes: CrTotals;
  /** Tracked ÷ estimated hours on done change requests (1 = on estimate). */
  estimateAccuracy: Sample;
};

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const v = s.length % 2 ? s[mid] : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
  return v ?? null;
}

const sample = (values: number[]): Sample => ({ value: median(values), n: values.length });
const rate = (hits: number, of: number): Rate => ({
  value: of === 0 ? null : hits / of,
  n: hits,
  of,
});

export function projectInsights(
  pages: InsightPage[],
  reviews: InsightReview[],
  changes: InsightChange[],
  now = new Date(),
): ProjectInsights {
  const cycle: number[] = [];
  const perStage: Record<TimedStage, number[]> = {
    design: [],
    development: [],
    qa: [],
    internal_review: [],
  };
  let moved = 0;
  let reworked = 0;
  let leftQa = 0;
  let qaForward = 0;

  for (const p of pages) {
    const spans = stageSpans(p.createdAt, p.moves, p.stage);
    const done = finishedAt(spans, p.moves, p.stage);
    if (done) cycle.push((done.getTime() - p.createdAt.getTime()) / DAY_MS);
    for (const st of TIMED_STAGES) {
      const finished = spans.filter((s) => s.stage === st && s.end !== null);
      if (finished.length > 0)
        perStage[st].push(finished.reduce((n, s) => n + spanMs(s, now), 0) / DAY_MS);
    }
    if (p.moves.length > 0) {
      moved += 1;
      if (reworkRounds(p.moves) > 0) reworked += 1;
    }
    const firstQaExit = [...p.moves]
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .find((m) => m.from === "qa");
    if (firstQaExit) {
      leftQa += 1;
      if (!firstQaExit.rework) qaForward += 1;
    }
  }

  const decided = reviews.filter(
    (r): r is InsightReview & { decidedAt: Date } =>
      r.decidedAt !== null && (r.status === "approved" || r.status === "changes_requested"),
  );
  const firstDecisionByPage = new Map<string, InsightReview & { decidedAt: Date }>();
  for (const r of [...decided].sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime()))
    if (!firstDecisionByPage.has(r.pageId)) firstDecisionByPage.set(r.pageId, r);
  const firsts = [...firstDecisionByPage.values()];
  const waiting = reviews.filter((r) => r.status === "open");
  const oldest = waiting.reduce<number | null>((max, r) => {
    const d = (now.getTime() - r.sharedAt.getTime()) / DAY_MS;
    return max === null || d > max ? d : max;
  }, null);

  const doneCrs = changes.filter(
    (c) => c.status === "done" && c.estimateMinutes !== null && c.estimateMinutes > 0,
  );

  return {
    pages: { total: pages.length, done: pages.filter((p) => p.stage === "done").length },
    cycleDays: sample(cycle),
    stageDays: {
      design: sample(perStage.design),
      development: sample(perStage.development),
      qa: sample(perStage.qa),
      internal_review: sample(perStage.internal_review),
    },
    reworkRate: rate(reworked, moved),
    firstPassQa: rate(qaForward, leftQa),
    clientTurnaroundHours: sample(
      decided.map((r) => (r.decidedAt.getTime() - r.sharedAt.getTime()) / HOUR_MS),
    ),
    firstTimeApproval: rate(firsts.filter((r) => r.status === "approved").length, firsts.length),
    clientWaiting: { count: waiting.length, oldestDays: oldest },
    changes: crTotals(changes),
    estimateAccuracy: sample(doneCrs.map((c) => c.actualMinutes / (c.estimateMinutes ?? 1))),
  };
}

/** "3.5 d", "18 h", "—" for no data. Days under 1 show as hours. */
export function formatDays(d: number | null): string {
  if (d === null) return "—";
  if (d < 1) return `${Math.round(d * 24)} h`;
  return `${d < 10 ? Math.round(d * 10) / 10 : Math.round(d)} d`;
}

export function formatPercent(r: Rate): string {
  return r.value === null ? "—" : `${Math.round(r.value * 100)}%`;
}
