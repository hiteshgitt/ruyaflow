import type {
  ChangeRequestSource,
  ChangeRequestStatus,
  ChangeRequestType,
  WorkItemType,
} from "@/server/db/schema/enums";
import type { Tone } from "./display";

export const CR_TYPE_LABEL: Record<ChangeRequestType, string> = {
  design: "Design change",
  development: "Development change",
  content: "Content change",
  defect: "Defect (not in scope)",
  scope: "Scope change",
};

export const CR_SOURCE_LABEL: Record<ChangeRequestSource, string> = {
  client: "Client",
  internal: "Internal",
};

export const CR_STATUS_LABEL: Record<ChangeRequestStatus, string> = {
  open: "Open",
  authorized: "Authorized",
  rejected: "Rejected",
  done: "Done",
};

/** Text + tone for a request; an open one without an estimate says so instead of "Open". */
export function crChip(cr: { status: ChangeRequestStatus; estimateMinutes: number | null }): {
  tone: Tone;
  label: string;
} {
  switch (cr.status) {
    case "open":
      return cr.estimateMinutes === null
        ? { tone: "unknown", label: "Needs estimate" }
        : { tone: "attention", label: "Awaiting decision" };
    case "authorized":
      return { tone: "progress", label: "Authorized" };
    case "rejected":
      return { tone: "neutral", label: "Rejected" };
    case "done":
      return { tone: "positive", label: "Done" };
  }
}

const NEXT: Record<ChangeRequestStatus, readonly ChangeRequestStatus[]> = {
  open: ["authorized", "rejected"],
  authorized: ["done"],
  rejected: [],
  done: [],
};

export type CrDecisionProblem =
  "not_allowed" | "needs_estimate" | "needs_reason" | "needs_pages" | null;

/**
 * Why a status change can't happen (null = it can). Authorizing needs an impact estimate and at
 * least one affected page; rejecting needs a reason.
 */
export function crDecisionProblem(
  from: ChangeRequestStatus,
  to: ChangeRequestStatus,
  cr: { estimateMinutes: number | null; pageCount: number; reason?: string | null },
): CrDecisionProblem {
  if (!NEXT[from].includes(to)) return "not_allowed";
  if (to === "authorized" && cr.estimateMinutes === null) return "needs_estimate";
  if (to === "authorized" && cr.pageCount === 0) return "needs_pages";
  if (to === "rejected" && !cr.reason?.trim()) return "needs_reason";
  return null;
}

export const CR_PROBLEM_MESSAGE: Record<Exclude<CrDecisionProblem, null>, string> = {
  not_allowed: "That status change isn't allowed",
  needs_estimate: "Add an impact estimate before authorizing",
  needs_pages: "Pick at least one affected page before authorizing",
  needs_reason: "Say why the change is rejected",
};

/** The task an authorized request creates on each affected page, and whose slot gets it. */
export const CR_TASK: Record<
  ChangeRequestType,
  { type: WorkItemType; slot: "designer" | "developer" | null }
> = {
  design: { type: "design", slot: "designer" },
  development: { type: "frontend", slot: "developer" },
  content: { type: "content", slot: null },
  defect: { type: "frontend", slot: "developer" },
  scope: { type: "frontend", slot: "developer" },
};

/** "1 h 30 m", "45 m", "0 m". */
export function formatMinutes(min: number | null): string {
  if (min === null) return "—";
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} m`;
  return r === 0 ? `${h} h` : `${h} h ${r} m`;
}

/** Parse "1.5", "2h", "90m", "1h 30m" into minutes; null when unreadable. */
export function parseHours(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  const hm = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?$/.exec(s);
  if (hm && (hm[1] || hm[2])) {
    const total = Number(hm[1] ?? 0) * 60 + Number(hm[2] ?? 0);
    return Number.isFinite(total) ? Math.round(total) : null;
  }
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 60);
  return null;
}

export type CrTotals = {
  open: number;
  needsEstimate: number;
  authorized: number;
  done: number;
  rejected: number;
  /** Authorized + done requests only: what was agreed. */
  agreedEstimateMin: number;
  agreedActualMin: number;
  billableEstimateMin: number;
  billableActualMin: number;
  scheduleImpactDays: number;
};

export function crTotals(
  rows: {
    status: ChangeRequestStatus;
    estimateMinutes: number | null;
    actualMinutes: number;
    billable: boolean;
    scheduleImpactDays: number | null;
  }[],
): CrTotals {
  const t: CrTotals = {
    open: 0,
    needsEstimate: 0,
    authorized: 0,
    done: 0,
    rejected: 0,
    agreedEstimateMin: 0,
    agreedActualMin: 0,
    billableEstimateMin: 0,
    billableActualMin: 0,
    scheduleImpactDays: 0,
  };
  for (const r of rows) {
    t[r.status] += 1;
    if (r.status === "open" && r.estimateMinutes === null) t.needsEstimate += 1;
    if (r.status !== "authorized" && r.status !== "done") continue;
    t.agreedEstimateMin += r.estimateMinutes ?? 0;
    t.agreedActualMin += r.actualMinutes;
    t.scheduleImpactDays += r.scheduleImpactDays ?? 0;
    if (r.billable) {
      t.billableEstimateMin += r.estimateMinutes ?? 0;
      t.billableActualMin += r.actualMinutes;
    }
  }
  return t;
}
