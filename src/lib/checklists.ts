import type { CheckStatus } from "@/server/db/schema/enums";
import type { CheckInput } from "./readiness";

/** What QA checks on every page before signing it off. Added to each new page. */
export const DEFAULT_QA_CHECKS = [
  "All bug fixes retested and closed",
  "Frontend matches the approved design",
  "Responsive on mobile, tablet and desktop",
  "Cross-browser (Chrome, Safari, Firefox, Edge)",
  "Performance and Core Web Vitals",
  "Backend: forms, APIs and integrations work",
  "Accessibility basics (keyboard, labels, contrast)",
  "Content and links (no placeholders or broken links)",
  "Security basics (HTTPS, no exposed data, form validation)",
] as const;

/** SEO details every page needs before go-live, when SEO is in scope. The note holds the value. */
export const DEFAULT_SEO_CHECKS = [
  "Meta title",
  "Meta description",
  "H1 heading",
  "Canonical URL",
  "Indexing and robots",
  "Open Graph image",
  "Redirects from old URLs",
  "Structured data",
  "Analytics and tracking",
] as const;

/** A check counts as done when it passed, or was explicitly excluded with a reason. */
const DONE: ReadonlySet<CheckStatus> = new Set(["passed", "excluded"]);

/** Statuses that need a note saying why: never let an exclusion or failure go unexplained. */
export const NOTE_REQUIRED: ReadonlySet<CheckStatus> = new Set([
  "failed",
  "excluded",
  "skipped",
  "unavailable",
]);

export type ChecklistProgress = {
  done: number;
  total: number;
  /** Mandatory checks still open, by label — shown so nothing fails silently. */
  open: { label: string; status: CheckStatus }[];
};

/** Progress of the mandatory checks. An empty checklist is never "complete". */
export function checklistProgress(checks: CheckInput[]): ChecklistProgress & { complete: boolean } {
  const mandatory = checks.filter((c) => c.mandatory);
  const open = mandatory
    .filter((c) => !DONE.has(c.status))
    .map((c) => ({ label: c.label ?? "Unnamed check", status: c.status }));
  return {
    done: mandatory.length - open.length,
    total: mandatory.length,
    open,
    complete: mandatory.length > 0 && open.length === 0,
  };
}
