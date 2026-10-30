import type { Role, Stage } from "@/server/db/schema/enums";
import {
  type CriterionCode,
  type GateEvidence,
  evaluateGate,
  nextStage,
  stageIndex,
} from "./gates";

/** A plain-language "who does what next" item derived from the failing gate criteria. */
export type NextStep = { code: CriterionCode | "move"; label: string; role: string };

const STEP: Record<CriterionCode, { label: string; role: string }> = {
  figma_link: { label: "Add the Figma design link", role: "Designer" },
  design_approved: { label: "Record the client's design approval", role: "BA" },
  staging_link: { label: "Add the staging link", role: "Developer" },
  no_blocking_defects: { label: "Fix critical/major bugs", role: "Developer" },
  qa_checklist_complete: { label: "Complete the QA checklist", role: "QA" },
  qa_signed_off: { label: "QA sign-off on staging", role: "QA" },
  internal_approved: { label: "Internal sign-off", role: "PM" },
  seo_ready: { label: "Complete SEO details and sign-off", role: "SEO" },
  no_mandatory_blockers: { label: "Resolve mandatory blockers", role: "Owner" },
};

/**
 * What must happen before the page can move to its next stage. Empty for `done`.
 * When nothing is missing, the only step is moving the page forward.
 */
export function nextSteps(stage: Stage, e: GateEvidence): NextStep[] {
  const to = nextStage(stage);
  if (!to) return [];
  const failing = evaluateGate(to, e);
  if (failing.length === 0)
    return [{ code: "move", label: "Move to the next stage", role: "Owner" }];
  return failing.map((c) => {
    const step = { code: c.code, ...STEP[c.code] };
    // When the client's own team does SEO, our PM chases and records their details.
    return c.code === "seo_ready" && e.seoOwner === "client_team"
      ? { ...step, label: "Get SEO details from the client's team", role: "PM" }
      : step;
  });
}

/** The `NextStep.role` label each project role acts on. Clients and viewers act on none. */
const STEP_ROLE: Partial<Record<Role, string>> = {
  org_admin: "PM",
  project_manager: "PM",
  business_analyst: "BA",
  designer: "Designer",
  developer: "Developer",
  qa: "QA",
  seo: "SEO",
};

/**
 * The steps on a page that are this person's to do: steps for their role, plus "Owner" steps
 * when they own the page.
 */
export function myNextSteps(steps: NextStep[], role: Role, isOwner: boolean): NextStep[] {
  const mine = STEP_ROLE[role];
  return steps.filter(
    (s) => (mine !== undefined && s.role === mine) || (isOwner && s.role === "Owner"),
  );
}

/**
 * The stages where each sign-off is decided. Design is approved before development starts, QA
 * signs off in QA, the PM reviews in internal review. SEO works on staging alongside QA and must
 * be signed off before go-live.
 */
export const DECISION_STAGES: Record<"design" | "qa" | "internal" | "seo", readonly Stage[]> = {
  design: ["design"],
  qa: ["qa"],
  internal: ["internal_review"],
  seo: ["qa", "internal_review"],
};
export type DecisionScope = keyof typeof DECISION_STAGES;

/** Whether a sign-off is due now, already behind the page, or still ahead of it. */
export function decisionTiming(scope: DecisionScope, stage: Stage): "open" | "past" | "upcoming" {
  const stages = DECISION_STAGES[scope];
  if (stages.includes(stage)) return "open";
  return stages.every((s) => stageIndex(s) < stageIndex(stage)) ? "past" : "upcoming";
}
