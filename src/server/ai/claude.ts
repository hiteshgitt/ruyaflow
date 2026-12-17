import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { BRIEF_SYSTEM, BriefSchema, type RawBrief } from "@/lib/ai-brief";
import { ValidationError } from "@/server/services/errors";

export const BRIEF_MODEL = "claude-opus-5-5";

/**
 * AI is off unless the operator sets ANTHROPIC_API_KEY on the server. Without it no project data
 * leaves the server and the UI says the feature isn't set up.
 */
export function aiConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY?.trim();
}

export type BriefGenerator = (userPrompt: string) => Promise<{ raw: RawBrief; model: string }>;

/** One structured-output call to Claude. Errors come back as plain, user-facing messages. */
export const generateBriefWithClaude: BriefGenerator = async (userPrompt) => {
  if (!aiConfigured()) throw new ValidationError("AI briefs aren't set up on this server");
  const client = new Anthropic({ timeout: 120_000, maxRetries: 1 });
  try {
    const res = await client.beta.messages.parse({
      model: BRIEF_MODEL,
      max_tokens: 8000,
      // If the model declines, the API re-runs the request on a suitable fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(BriefSchema) },
      system: BRIEF_SYSTEM,
      messages: [{ role: "user", content: userPrompt }],
    });
    if (res.stop_reason === "refusal")
      throw new ValidationError("The AI declined to write a brief for this page");
    if (res.stop_reason === "max_tokens" || !res.parsed_output)
      throw new ValidationError("The AI's answer was incomplete — try again");
    return { raw: res.parsed_output, model: res.model };
  } catch (e) {
    if (e instanceof ValidationError) throw e;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
      throw new ValidationError("The server's AI key was rejected — ask an admin to check it");
    if (e instanceof Anthropic.RateLimitError)
      throw new ValidationError("The AI service is busy — try again in a minute");
    if (e instanceof Anthropic.APIConnectionError)
      throw new ValidationError("Couldn't reach the AI service — try again");
    if (e instanceof Anthropic.APIError)
      throw new ValidationError(`The AI service returned an error (${e.status ?? "unknown"})`);
    throw e;
  }
};
