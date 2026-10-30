import type {
  ApprovalDecision,
  CheckStatus,
  DefectSeverity,
  DefectStatus,
} from "@/server/db/schema/enums";

/**
 * Readiness model (PRD §9.3). Each measure is separate and says where it came from.
 * Nothing here collapses into a single "% complete".
 */

export type Source = { source: string; evaluatedAt: Date };

export type WorkItemInput = { done: boolean; excluded: boolean; title?: string };
export type CheckInput = {
  status: CheckStatus;
  mandatory: boolean;
  label?: string;
  artifactVersionId?: string | null;
};
export type DefectInput = { severity: DefectSeverity; status: DefectStatus };
export type ApprovalInput = {
  decision: ApprovalDecision;
  artifactVersionId: string;
  invalidatedAt: Date | null;
  createdAt: Date;
};
export type BlockerInput = { mandatory: boolean; resolvedAt: Date | null; reason?: string };

export type ImplementationProgress = Source & { done: number; total: number; excluded: number };
export type VerificationCoverage = Source & {
  withResult: number;
  required: number;
  excluded: number;
  unavailable: number;
};
export type TestResult = Source &
  Record<"passed" | "failed" | "skipped" | "unrun", number> & {
    unavailable: number;
  };
export type QaStatus = Source & {
  open: Record<DefectSeverity, number>;
  awaitingRetest: number;
  state: "clear" | "open_defects" | "blocking_defects" | "not_tested";
};
export type ApprovalStatus = Source & {
  state: "approved" | "rejected" | "changes_requested" | "pending" | "stale";
  versionId: string | null;
};

export const OPEN_DEFECT: ReadonlySet<DefectStatus> = new Set([
  "open",
  "in_progress",
  "reopened",
  "fixed",
  "retest",
]);

export function implementationProgress(
  items: WorkItemInput[],
  now = new Date(),
): ImplementationProgress {
  const inScope = items.filter((i) => !i.excluded);
  return {
    done: inScope.filter((i) => i.done).length,
    total: inScope.length,
    excluded: items.length - inScope.length,
    source: "work items",
    evaluatedAt: now,
  };
}

/** A check "has a result" only if it passed or failed. Unrun / unavailable / skipped do not count. */
export function verificationCoverage(checks: CheckInput[], now = new Date()): VerificationCoverage {
  const required = checks.filter((c) => c.mandatory && c.status !== "excluded");
  return {
    withResult: required.filter((c) => c.status === "passed" || c.status === "failed").length,
    required: required.length,
    excluded: checks.filter((c) => c.status === "excluded").length,
    unavailable: required.filter((c) => c.status === "unavailable").length,
    source: "checklist",
    evaluatedAt: now,
  };
}

export function testResult(checks: CheckInput[], now = new Date()): TestResult {
  const r: TestResult = {
    passed: 0,
    failed: 0,
    skipped: 0,
    unrun: 0,
    unavailable: 0,
    source: "QA checks",
    evaluatedAt: now,
  };
  for (const c of checks) if (c.status !== "excluded") r[c.status] += 1;
  return r;
}

export function qaStatus(defects: DefectInput[], checksRun: boolean, now = new Date()): QaStatus {
  const open: Record<DefectSeverity, number> = { critical: 0, major: 0, minor: 0, trivial: 0 };
  let awaitingRetest = 0;
  for (const d of defects) {
    if (!OPEN_DEFECT.has(d.status)) continue;
    open[d.severity] += 1;
    if (d.status === "fixed" || d.status === "retest") awaitingRetest += 1;
  }
  const total = open.critical + open.major + open.minor + open.trivial;
  const state =
    open.critical + open.major > 0
      ? "blocking_defects"
      : total > 0
        ? "open_defects"
        : checksRun
          ? "clear"
          : "not_tested";
  return { open, awaitingRetest, state, source: "defects", evaluatedAt: now };
}

/** Latest non-invalidated decision, and only if it is for the current version. */
export function approvalStatus(
  approvals: ApprovalInput[],
  currentVersionId: string | null,
  now = new Date(),
): ApprovalStatus {
  const base = { source: "approvals", evaluatedAt: now, versionId: currentVersionId };
  const valid = approvals
    .filter((a) => a.invalidatedAt === null)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const latest = valid[0];
  if (!latest || !currentVersionId) {
    const hadAny = approvals.length > 0;
    return { ...base, state: hadAny ? "stale" : "pending" };
  }
  if (latest.artifactVersionId !== currentVersionId) return { ...base, state: "stale" };
  return { ...base, state: latest.decision };
}

export function openMandatoryBlockers(blockers: BlockerInput[]): BlockerInput[] {
  return blockers.filter((b) => b.mandatory && b.resolvedAt === null);
}
