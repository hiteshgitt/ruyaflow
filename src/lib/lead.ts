import { z } from "zod";
import { LEAD_TEAM_SIZES } from "@/server/db/schema/enums";

export const TEAM_SIZE_LABEL: Record<(typeof LEAD_TEAM_SIZES)[number], string> = {
  "1-5": "1–5 people",
  "6-15": "6–15 people",
  "16-50": "16–50 people",
  "51+": "51+ people",
};

/** Book-a-demo form, shared by the client form and the server action. */
export const leadSchema = z.object({
  name: z.string().trim().min(1, "Tell us your name").max(120),
  email: z.email("Enter a work email we can reply to").max(200),
  agency: z.string().trim().min(1, "Which agency or team are you with?").max(160),
  teamSize: z.enum(LEAD_TEAM_SIZES, "Pick your team size"),
  message: z.string().trim().max(2000, "Keep it under 2000 characters").optional(),
  preferredTime: z.string().trim().max(120).optional(),
  /** Honeypot: hidden from people, filled by naive bots. */
  website: z.string().max(200).optional(),
  /** When the form was rendered (ms since epoch), for a time-to-submit check. */
  startedAt: z.number().int().nonnegative(),
});
export type LeadInput = z.infer<typeof leadSchema>;
