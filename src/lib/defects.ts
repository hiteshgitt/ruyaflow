import type { Chip } from "@/lib/display";
import type { Capability } from "@/server/auth/permissions";
import type { DefectSeverity, DefectStatus } from "@/server/db/schema/enums";

/**
 * Bug lifecycle: developers move bugs to in progress / fixed; QA retests and closes or reopens.
 * A fixed bug still counts as open until QA closes it.
 */
export const DEFECT_TRANSITIONS: Record<DefectStatus, readonly DefectStatus[]> = {
  open: ["in_progress", "fixed", "wont_fix"],
  in_progress: ["fixed", "wont_fix"],
  reopened: ["in_progress", "fixed", "wont_fix"],
  fixed: ["closed", "reopened"],
  retest: ["closed", "reopened"],
  closed: ["reopened"],
  wont_fix: ["reopened"],
};

export const DEFECT_STATUS_LABEL: Record<DefectStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  fixed: "Fixed — needs retest",
  retest: "Retest",
  closed: "Closed",
  reopened: "Reopened",
  wont_fix: "Won't fix",
};

export const DEFECT_ACTION_LABEL: Record<DefectStatus, string> = {
  open: "Open",
  in_progress: "Start fixing",
  fixed: "Mark fixed",
  retest: "Send to retest",
  closed: "Close (verified)",
  reopened: "Reopen",
  wont_fix: "Won't fix",
};

export const BLOCKING_SEVERITIES: ReadonlySet<DefectSeverity> = new Set(["critical", "major"]);

export const SEVERITY_LABEL: Record<DefectSeverity, string> = {
  critical: "Critical",
  major: "Major",
  minor: "Minor",
  trivial: "Trivial",
};

export function severityChip(s: DefectSeverity): Chip {
  return {
    tone: BLOCKING_SEVERITIES.has(s) ? "negative" : s === "minor" ? "attention" : "neutral",
    label: SEVERITY_LABEL[s],
  };
}

export function canMoveDefect(from: DefectStatus, to: DefectStatus): boolean {
  return DEFECT_TRANSITIONS[from].includes(to);
}

/** Capabilities needed to move a bug to `to`. All must be held. */
export function defectTransitionCaps(to: DefectStatus, severity: DefectSeverity): Capability[] {
  switch (to) {
    case "in_progress":
    case "fixed":
    case "retest":
    case "open":
      return ["defect:write"];
    case "closed":
    case "reopened":
      return ["defect:triage"];
    case "wont_fix":
      // Waiving a blocking bug is an exception decision, so it needs a PM.
      return BLOCKING_SEVERITIES.has(severity)
        ? ["defect:triage", "exception:approve"]
        : ["defect:triage"];
  }
}

export function defectNeedsReason(to: DefectStatus): boolean {
  return to === "reopened" || to === "wont_fix";
}

export function formatDefectKey(n: number): string {
  return `BUG-${String(n).padStart(3, "0")}`;
}
