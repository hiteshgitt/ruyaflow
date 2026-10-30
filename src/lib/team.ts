import type { Stage } from "@/server/db/schema/enums";

/** Per-page roles a person can be assigned to, beside the page owner. */
export const PAGE_ROLE_SLOTS = ["designer", "developer", "qa", "seo"] as const;
export type PageRoleSlot = (typeof PAGE_ROLE_SLOTS)[number];

export const SLOT_LABEL: Record<PageRoleSlot, string> = {
  designer: "Designer",
  developer: "Developer",
  qa: "QA",
  seo: "SEO",
};

export const LEAD_LABEL: Record<PageRoleSlot, string> = {
  designer: "Design lead",
  developer: "Dev lead",
  qa: "QA lead",
  seo: "SEO lead",
};

export const isPageRoleSlot = (v: string): v is PageRoleSlot =>
  (PAGE_ROLE_SLOTS as readonly string[]).includes(v);

/**
 * Who may fill a slot: anyone with team:assign (admin, PM, BA) fills every slot; a team lead
 * fills only their own discipline's slot.
 */
export function canAssignSlot(
  who: { teamAssign: boolean; leadOf: readonly PageRoleSlot[] },
  slot: PageRoleSlot,
) {
  return who.teamAssign || who.leadOf.includes(slot);
}

/** The person whose turn it is at each stage, so the register can say who is on it now. */
export function stageSlot(stage: Stage): PageRoleSlot | null {
  if (stage === "design") return "designer";
  if (stage === "development") return "developer";
  if (stage === "qa") return "qa";
  return null;
}
