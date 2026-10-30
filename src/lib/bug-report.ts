import type { DefectSeverity, DefectStatus } from "@/server/db/schema/enums";
import { BLOCKING_SEVERITIES } from "./defects";

/**
 * QA / developer reliability, computed only from bug rows and their audited status moves.
 * Every rate keeps its numerator and denominator; with nothing to measure the value is null
 * ("not enough data"), never 0 %.
 */
export type ReportBug = {
  id: string;
  severity: DefectSeverity;
  status: DefectStatus;
  assigneeId: string | null;
  reportedById: string | null;
  createdAt: Date;
};

export type ReportEvent = {
  defectId: string;
  action: string;
  actorId: string | null;
  before: unknown;
  after: unknown;
  createdAt: Date;
};

export type Ratio = { n: number; of: number; value: number | null };

export type DeveloperStats = {
  userId: string;
  assignedNow: number;
  stillToFix: number;
  fixed: number;
  /** Fixes QA later reopened, out of all fixes by this developer. */
  reopenedAfterFix: Ratio;
  /** Average hours from bug opened (or reopened) to marked fixed. */
  avgHoursToFix: number | null;
};

export type QaStats = {
  userId: string;
  reported: number;
  reportedBlocking: number;
  verifiedClosed: number;
  sentBack: number;
  wontFix: number;
  awaitingRetest: number;
  /** Average hours from "fixed" to QA closing or reopening it. */
  avgHoursToRetest: number | null;
};

export type BugReport = {
  totals: {
    bugs: number;
    open: number;
    awaitingRetest: number;
    closed: number;
    wontFix: number;
    blockingOpen: number;
  };
  developers: DeveloperStats[];
  qa: QaStats[];
};

const OPEN: ReadonlySet<DefectStatus> = new Set(["open", "in_progress", "reopened"]);
const RETEST: ReadonlySet<DefectStatus> = new Set(["fixed", "retest"]);

function statusTo(e: ReportEvent): DefectStatus | null {
  if (e.action !== "defect.status" || typeof e.after !== "object" || e.after === null) return null;
  const s = (e.after as { status?: unknown }).status;
  return typeof s === "string" ? (s as DefectStatus) : null;
}

const hours = (from: Date, to: Date) => (to.getTime() - from.getTime()) / 3_600_000;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const ratio = (n: number, of: number): Ratio => ({ n, of, value: of ? n / of : null });

export function buildBugReport(bugs: ReportBug[], events: ReportEvent[]): BugReport {
  const dev = new Map<string, DeveloperStats & { fixHours: number[] }>();
  const qa = new Map<string, QaStats & { retestHours: number[] }>();
  const devOf = (id: string) => {
    let s = dev.get(id);
    if (!s) {
      s = {
        userId: id,
        assignedNow: 0,
        stillToFix: 0,
        fixed: 0,
        reopenedAfterFix: ratio(0, 0),
        avgHoursToFix: null,
        fixHours: [],
      };
      dev.set(id, s);
    }
    return s;
  };
  const qaOf = (id: string) => {
    let s = qa.get(id);
    if (!s) {
      s = {
        userId: id,
        reported: 0,
        reportedBlocking: 0,
        verifiedClosed: 0,
        sentBack: 0,
        wontFix: 0,
        awaitingRetest: 0,
        avgHoursToRetest: null,
        retestHours: [],
      };
      qa.set(id, s);
    }
    return s;
  };

  const totals = {
    bugs: bugs.length,
    open: 0,
    awaitingRetest: 0,
    closed: 0,
    wontFix: 0,
    blockingOpen: 0,
  };
  for (const b of bugs) {
    if (OPEN.has(b.status)) totals.open++;
    if (RETEST.has(b.status)) totals.awaitingRetest++;
    if (b.status === "closed") totals.closed++;
    if (b.status === "wont_fix") totals.wontFix++;
    if ((OPEN.has(b.status) || RETEST.has(b.status)) && BLOCKING_SEVERITIES.has(b.severity))
      totals.blockingOpen++;
    if (b.assigneeId) {
      const d = devOf(b.assigneeId);
      d.assignedNow++;
      if (OPEN.has(b.status)) d.stillToFix++;
    }
    if (b.reportedById) {
      const q = qaOf(b.reportedById);
      q.reported++;
      if (BLOCKING_SEVERITIES.has(b.severity)) q.reportedBlocking++;
      if (RETEST.has(b.status)) q.awaitingRetest++;
    }
  }

  const byBug = new Map<string, ReportEvent[]>();
  for (const e of events) byBug.set(e.defectId, [...(byBug.get(e.defectId) ?? []), e]);

  for (const b of bugs) {
    const evs = (byBug.get(b.id) ?? []).toSorted(
      (x, y) => x.createdAt.getTime() - y.createdAt.getTime(),
    );
    let workStart = b.createdAt;
    let lastFix: { by: string | null; at: Date } | null = null;
    for (const e of evs) {
      const to = statusTo(e);
      if (!to) continue;
      if (to === "fixed" && e.actorId) {
        const d = devOf(e.actorId);
        d.fixed++;
        d.fixHours.push(hours(workStart, e.createdAt));
        lastFix = { by: e.actorId, at: e.createdAt };
      } else if (to === "fixed") {
        lastFix = { by: null, at: e.createdAt };
      }
      if ((to === "closed" || to === "reopened") && e.actorId) {
        const q = qaOf(e.actorId);
        if (to === "closed") q.verifiedClosed++;
        else q.sentBack++;
        if (lastFix) q.retestHours.push(hours(lastFix.at, e.createdAt));
      }
      if (to === "reopened") {
        if (lastFix?.by) {
          const d = devOf(lastFix.by);
          d.reopenedAfterFix = { ...d.reopenedAfterFix, n: d.reopenedAfterFix.n + 1 };
        }
        workStart = e.createdAt;
        lastFix = null;
      }
      if (to === "closed") lastFix = null;
      if (to === "wont_fix" && e.actorId) qaOf(e.actorId).wontFix++;
    }
  }

  return {
    totals,
    developers: [...dev.values()]
      .map(({ fixHours, ...d }) => ({
        ...d,
        reopenedAfterFix: ratio(d.reopenedAfterFix.n, d.fixed),
        avgHoursToFix: avg(fixHours),
      }))
      .filter((d) => d.assignedNow || d.fixed),
    qa: [...qa.values()]
      .map(({ retestHours, ...q }) => ({ ...q, avgHoursToRetest: avg(retestHours) }))
      .filter((q) => q.reported || q.verifiedClosed || q.sentBack || q.wontFix),
  };
}

export function formatHours(h: number | null): string {
  if (h === null) return "Not enough data";
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} days`;
}

export function formatRatio(r: Ratio): string {
  return r.value === null ? "Not enough data" : `${Math.round(r.value * 100)}% (${r.n} of ${r.of})`;
}
