import { STAGES, type SeoOwner, type Stage } from "@/server/db/schema/enums";
import { checklistProgress } from "./checklists";
import {
  approvalStatus,
  openMandatoryBlockers,
  qaStatus,
  type ApprovalInput,
  type ApprovalStatus,
  type BlockerInput,
  type CheckInput,
  type DefectInput,
} from "./readiness";

/** Stable codes — gate exceptions reference these in their `scope`. */
export const CRITERIA = {
  figma_link: "Figma design link added",
  design_approved: "Client approved the current design (recorded by BA)",
  staging_link: "Staging link added",
  no_blocking_defects: "No open critical or major bugs",
  qa_checklist_complete: "QA checklist complete",
  qa_signed_off: "QA signed off the current staging build",
  internal_approved: "PM signed off the current staging build",
  seo_ready: "SEO details complete and signed off",
  no_mandatory_blockers: "No open mandatory blockers",
} as const;
export type CriterionCode = keyof typeof CRITERIA;

export type Criterion = { code: CriterionCode; label: string; detail?: string };

export type GateEvidence = {
  designVersionId: string | null;
  designUrl: string | null;
  buildVersionId: string | null;
  buildUrl: string | null;
  designApprovals: ApprovalInput[];
  qaApprovals: ApprovalInput[];
  internalApprovals: ApprovalInput[];
  /** QA sign-off checklist (bug fixes, frontend, backend, performance…). */
  qaChecks: CheckInput[];
  /** SEO is optional per project; when not in scope its gate is skipped (and says so). */
  seoOwner: SeoOwner;
  seoChecks: CheckInput[];
  seoApprovals: ApprovalInput[];
  defects: DefectInput[];
  blockers: BlockerInput[];
};

export type ExceptionInput = {
  gate: Stage;
  scope: string[];
  status: string;
  expiresAt: Date | null;
};

export function stageIndex(s: Stage): number {
  return STAGES.indexOf(s);
}

export function nextStage(s: Stage): Stage | null {
  return STAGES[stageIndex(s) + 1] ?? null;
}

function fail(code: CriterionCode, detail?: string): Criterion {
  return { code, label: CRITERIA[code], detail };
}

/** Criteria failing for entering `to` from the stage before it. Empty = gate passes. */
export function evaluateGate(to: Stage, e: GateEvidence): Criterion[] {
  const out: Criterion[] = [];
  const blockers = openMandatoryBlockers(e.blockers);
  if (blockers.length > 0) out.push(fail("no_mandatory_blockers", `${blockers.length} open`));

  switch (to) {
    case "design":
      break;
    case "development": {
      if (!e.designUrl) out.push(fail("figma_link"));
      const design = approvalStatus(e.designApprovals, e.designVersionId).state;
      if (design !== "approved") out.push(fail("design_approved", APPROVAL_DETAIL[design]));
      break;
    }
    case "qa":
      if (!e.buildUrl) out.push(fail("staging_link"));
      break;
    case "internal_review": {
      const qa = qaStatus(e.defects, true);
      const blocking = qa.open.critical + qa.open.major;
      if (blocking > 0) out.push(fail("no_blocking_defects", `${blocking} open`));
      const checklist = checklistProgress(e.qaChecks);
      if (!checklist.complete) out.push(fail("qa_checklist_complete", checklistDetail(checklist)));
      const signoff = approvalStatus(e.qaApprovals, e.buildVersionId).state;
      if (signoff !== "approved") out.push(fail("qa_signed_off", APPROVAL_DETAIL[signoff]));
      break;
    }
    case "done": {
      const signoff = approvalStatus(e.internalApprovals, e.buildVersionId).state;
      if (signoff !== "approved") out.push(fail("internal_approved", APPROVAL_DETAIL[signoff]));
      if (e.seoOwner !== "not_in_scope") {
        const seo = checklistProgress(e.seoChecks);
        const seoSignoff = approvalStatus(e.seoApprovals, e.buildVersionId).state;
        if (!seo.complete) out.push(fail("seo_ready", checklistDetail(seo)));
        else if (seoSignoff !== "approved")
          out.push(fail("seo_ready", `Sign-off: ${APPROVAL_DETAIL[seoSignoff]}`));
      }
      break;
    }
  }
  return out;
}

const APPROVAL_DETAIL: Record<ApprovalStatus["state"], string | undefined> = {
  approved: undefined,
  pending: "Not reviewed yet",
  stale: "Link changed since the last review",
  rejected: "Rejected",
  changes_requested: "Changes requested",
};

function checklistDetail(p: ReturnType<typeof checklistProgress>): string {
  return p.total === 0 ? "No checks on this page" : `${p.done} of ${p.total} done`;
}

export function exceptionCovers(
  ex: ExceptionInput,
  gate: Stage,
  code: CriterionCode,
  now = new Date(),
): boolean {
  return (
    ex.status === "approved" &&
    ex.gate === gate &&
    (ex.expiresAt === null || ex.expiresAt > now) &&
    ex.scope.includes(code)
  );
}

/** Failing criteria that no valid exception covers. */
export function uncoveredCriteria(
  failing: Criterion[],
  gate: Stage,
  exceptions: ExceptionInput[],
  now = new Date(),
): Criterion[] {
  return failing.filter((c) => !exceptions.some((ex) => exceptionCovers(ex, gate, c.code, now)));
}

export type ReleaseReadiness = {
  state: "ready" | "blocked" | "not_evaluated";
  failing: Criterion[];
  evaluatedAt: Date;
  source: string;
};

/** Readiness to be done. Mandatory blockers force `blocked` regardless of anything else. */
export function releaseReadiness(
  stage: Stage,
  e: GateEvidence,
  now = new Date(),
): ReleaseReadiness {
  const base = { evaluatedAt: now, source: "gate criteria" };
  if (openMandatoryBlockers(e.blockers).length > 0)
    return { ...base, state: "blocked", failing: evaluateGate("done", e) };
  if (stageIndex(stage) < stageIndex("qa")) return { ...base, state: "not_evaluated", failing: [] };
  const failing = [...evaluateGate("internal_review", e), ...evaluateGate("done", e)].filter(
    (c, i, arr) => arr.findIndex((x) => x.code === c.code) === i,
  );
  return { ...base, state: failing.length ? "blocked" : "ready", failing };
}
