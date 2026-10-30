"use server";

import { headers } from "next/headers";
import { type LeadInput, leadSchema } from "@/lib/lead";
import { parse, run } from "@/server/action-utils";
import { submitLead } from "@/server/services/leads";

export async function requestDemo(input: LeadInput) {
  return run(async () => {
    const data = parse(leadSchema, input);
    // Apache appends the real client address last; earlier entries are client-supplied.
    const forwarded = (await headers()).get("x-forwarded-for");
    const ip = forwarded?.split(",").at(-1)?.trim() || "unknown";
    await submitLead(data, { ip, elapsedMs: Date.now() - data.startedAt });
    return null;
  });
}
