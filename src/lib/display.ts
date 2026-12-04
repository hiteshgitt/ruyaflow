import type { ReleaseReadiness } from "./gates";
import type {
  ApprovalStatus,
  ImplementationProgress,
  QaStatus,
  TestResult,
  VerificationCoverage,
} from "./readiness";
import type { ProjectCategory, Stage } from "@/server/db/schema/enums";

/** Presentation mapping only. Each readiness measure keeps its own chip; nothing is merged into a score. */
export type Tone = "positive" | "progress" | "attention" | "negative" | "neutral" | "unknown";
export type Chip = { tone: Tone; label: string };

export const STAGE_LABEL: Record<Stage, string> = {
  design: "Design",
  development: "Development",
  qa: "QA",
  internal_review: "Internal review",
  done: "Done",
};
export const STAGE_OPTIONS = Object.keys(STAGE_LABEL) as Stage[];

export const PROJECT_CATEGORY_LABEL: Record<ProjectCategory, string> = {
  website: "Website",
  landing_page: "Landing page",
  daily_changes: "Daily changes",
};
export const PROJECT_CATEGORY_OPTIONS = Object.keys(PROJECT_CATEGORY_LABEL) as ProjectCategory[];

/**
 * How we talk about delivery rows in each category. Same page entity underneath —
 * only the words change (Website pages vs LPs vs daily changes).
 */
export type DeliveryUnitCopy = {
  singular: string;
  plural: string;
  /** Primary CTA, e.g. "Add landing page". */
  add: string;
  /** Table / register column header. */
  column: string;
  /** Dialog body hint under the title. */
  listHint: string;
  placeholder: string;
  emptyProject: string;
  emptyFiltered: string;
  searchAria: string;
  registerAria: string;
  registerHelp: string;
};

export const DELIVERY_UNIT: Record<ProjectCategory, DeliveryUnitCopy> = {
  website: {
    singular: "page",
    plural: "pages",
    add: "Add pages",
    column: "Page",
    listHint:
      "One page per line, or paste a sitemap. Optional path and section after a bar: About us | /about | Company",
    placeholder: "Home | /\nPricing | /pricing\nContact | /contact",
    emptyProject: "No pages in this project yet.",
    emptyFiltered: "No pages match these filters.",
    searchAria: "Search pages",
    registerAria: "Page register",
    registerHelp:
      "Pages with stage, owner, design and staging links, bugs and each sign-off. Use arrow keys to move between pages and Enter to open details.",
  },
  landing_page: {
    singular: "landing page",
    plural: "landing pages",
    add: "Add landing page",
    column: "Landing page",
    listHint:
      "One landing page per line — e.g. Brand LP, MBA LP. Optional path after a bar: Brand LP | /brand",
    placeholder: "Brand LP | /brand\nMBA LP | /mba\nAdmissions LP | /admissions",
    emptyProject: "No landing pages in this project yet.",
    emptyFiltered: "No landing pages match these filters.",
    searchAria: "Search landing pages",
    registerAria: "Landing page register",
    registerHelp:
      "Landing pages with stage, owner, design and staging links, bugs and each sign-off. Use arrow keys to move between rows and Enter to open details.",
  },
  daily_changes: {
    singular: "change",
    plural: "changes",
    add: "Add change",
    column: "Change",
    listHint:
      "One daily change per line — what needs updating. Optional path after a bar: Homepage banner | /",
    placeholder: "Homepage banner update | /\nPricing copy tweak | /pricing\nFooter phone number",
    emptyProject: "No changes in this project yet.",
    emptyFiltered: "No changes match these filters.",
    searchAria: "Search changes",
    registerAria: "Daily changes register",
    registerHelp:
      "Daily changes with stage, owner, design and staging links, bugs and each sign-off. Use arrow keys to move between rows and Enter to open details.",
  },
};

export function stageChip(stage: Stage): Chip {
  if (stage === "done") return { tone: "positive", label: STAGE_LABEL.done };
  return { tone: "progress", label: STAGE_LABEL[stage] };
}

/**
 * Design status worked out from evidence — the stage, the Figma link and the BA's decision —
 * so it can never disagree with the stepper or the approval chip.
 */
export function designChip(
  stage: Stage,
  hasLink: boolean,
  approval: ApprovalStatus["state"],
): Chip {
  if (stage !== "design") {
    if (approval === "approved") return { tone: "positive", label: "Done · approved by BA" };
    if (approval === "stale")
      return { tone: "attention", label: "Figma link changed — BA to review again" };
    return { tone: "attention", label: "Moved on without a current BA approval" };
  }
  switch (approval) {
    case "approved":
      return { tone: "positive", label: "Approved · ready for development" };
    case "changes_requested":
    case "rejected":
      return { tone: "negative", label: "Changes requested by BA" };
    case "stale":
      return { tone: "attention", label: "Figma link changed — BA to review again" };
  }
  return hasLink
    ? { tone: "attention", label: "Waiting for BA review" }
    : { tone: "neutral", label: "Not started · no Figma link yet" };
}

/** Done/total of the developer's own task list — the denominator is always shown, never a bare %. */
export function implementationChip(p: ImplementationProgress): Chip {
  const extra = p.excluded > 0 ? ` · ${p.excluded} excluded` : "";
  if (p.total === 0)
    return {
      tone: "unknown",
      label: p.excluded > 0 ? `No tasks in scope${extra}` : "No tasks listed yet",
    };
  if (p.done === p.total) return { tone: "positive", label: `All ${p.total} tasks done${extra}` };
  return { tone: "progress", label: `${p.done}/${p.total} tasks done${extra}` };
}

export function verificationChip(v: VerificationCoverage): Chip {
  if (v.required === 0) return { tone: "unknown", label: "No checks defined" };
  if (v.withResult === v.required) return { tone: "positive", label: "Covered" };
  if (v.withResult === 0) return { tone: "unknown", label: "Not run" };
  return { tone: "progress", label: "Partial" };
}

export function testChip(t: TestResult): Chip {
  if (t.failed > 0) return { tone: "negative", label: `${t.failed} failed` };
  if (t.unavailable > 0) return { tone: "unknown", label: `${t.unavailable} unavailable` };
  if (t.unrun + t.skipped > 0) return { tone: "unknown", label: `${t.unrun + t.skipped} not run` };
  if (t.passed > 0) return { tone: "positive", label: "All passed" };
  return { tone: "unknown", label: "No tests" };
}

export function qaChip(q: QaStatus): Chip {
  switch (q.state) {
    case "blocking_defects":
      return { tone: "negative", label: `${q.open.critical + q.open.major} blocking` };
    case "open_defects":
      return { tone: "attention", label: `${q.open.minor + q.open.trivial} minor open` };
    case "clear":
      return { tone: "positive", label: "Clear" };
    default:
      return { tone: "unknown", label: "Not tested" };
  }
}

export function approvalChip(a: ApprovalStatus): Chip {
  switch (a.state) {
    case "approved":
      return { tone: "positive", label: "Approved" };
    case "rejected":
      return { tone: "negative", label: "Rejected" };
    case "changes_requested":
      return { tone: "negative", label: "Changes requested" };
    case "stale":
      return { tone: "attention", label: "Link changed — review again" };
    default:
      return { tone: "neutral", label: "Not reviewed" };
  }
}

export function releaseChip(r: ReleaseReadiness): Chip {
  if (r.state === "ready") return { tone: "positive", label: "Ready" };
  if (r.state === "blocked") return { tone: "negative", label: `Blocked · ${r.failing.length}` };
  return { tone: "unknown", label: "Not evaluated" };
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase() ||
    "?"
  );
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["week", 604_800],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];

export function relativeTime(date: Date | string, now = new Date()): string {
  const secs = Math.round((new Date(date).getTime() - now.getTime()) / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(secs) >= size) return rtf.format(Math.round(secs / size), unit);
  }
  return "just now";
}

export function formatDate(date: Date | string | null): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("en", { day: "numeric", month: "short" }).format(new Date(date));
}

export function humanize(code: string): string {
  const s = code.replace(/[._]/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Lower-case a label for use mid-sentence, keeping acronyms: "QA testing" → "QA testing",
 * "Developer lead" → "developer lead", "SEO" → "SEO".
 */
export function lowerLabel(label: string): string {
  return label
    .split(" ")
    .map((w) => (/^[A-Z0-9]{2,}/.test(w) ? w : w.toLowerCase()))
    .join(" ");
}
