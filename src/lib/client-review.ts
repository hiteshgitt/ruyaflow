import type { ClientReviewStatus } from "@/server/db/schema/enums";
import type { Tone } from "./display";

/** Client-facing wording for a shared review. */
export const REVIEW_CHIP: Record<ClientReviewStatus, { tone: Tone; label: string }> = {
  open: { tone: "attention", label: "Waiting for your review" },
  approved: { tone: "positive", label: "Approved" },
  changes_requested: { tone: "negative", label: "Changes requested" },
  superseded: { tone: "neutral", label: "Replaced by a newer version" },
  withdrawn: { tone: "neutral", label: "Withdrawn by the team" },
};

/** The same states in the team's words. */
export const TEAM_REVIEW_CHIP: Record<ClientReviewStatus, { tone: Tone; label: string }> = {
  open: { tone: "attention", label: "With the client" },
  approved: { tone: "positive", label: "Client approved" },
  changes_requested: { tone: "negative", label: "Client asked for changes" },
  superseded: { tone: "unknown", label: "Out of date — newer build" },
  withdrawn: { tone: "neutral", label: "Withdrawn" },
};
