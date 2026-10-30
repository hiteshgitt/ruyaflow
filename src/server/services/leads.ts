import "server-only";
import { createHash } from "node:crypto";
import { and, count, eq, gte } from "drizzle-orm";
import { db } from "@/server/db";
import { lead } from "@/server/db/schema";
import type { LeadInput } from "@/lib/lead";
import { ValidationError } from "./errors";

const MIN_FILL_MS = 2_500;
const MAX_PER_HOUR = 3;
const HOUR = 3_600_000;

export function hashIp(ip: string) {
  return createHash("sha256")
    .update(`${ip}:${process.env.BETTER_AUTH_SECRET ?? ""}`)
    .digest("hex");
}

/**
 * Public book-a-demo intake. There is no ctx because the caller is an anonymous visitor and
 * leads are not tenant data. Spam is filtered with a honeypot, a minimum fill time and a
 * per-IP hourly limit kept in Postgres so it survives restarts and multiple PM2 workers.
 */
export async function submitLead(
  input: LeadInput,
  meta: { ip: string; elapsedMs: number },
  now = new Date(),
): Promise<{ stored: boolean }> {
  // Bots get a normal-looking success so they learn nothing.
  if (input.website) return { stored: false };
  if (meta.elapsedMs < MIN_FILL_MS) {
    throw new ValidationError("That was quick — please check the form and send it again.");
  }

  const ipHash = hashIp(meta.ip);
  const [recent] = await db
    .select({ n: count() })
    .from(lead)
    .where(and(eq(lead.ipHash, ipHash), gte(lead.createdAt, new Date(now.getTime() - HOUR))));
  if ((recent?.n ?? 0) >= MAX_PER_HOUR) {
    throw new ValidationError(
      "We’ve already received a few requests from you. Please try again in an hour.",
    );
  }

  await db.insert(lead).values({
    name: input.name,
    email: input.email.toLowerCase(),
    agency: input.agency,
    teamSize: input.teamSize,
    message: input.message || null,
    preferredTime: input.preferredTime || null,
    ipHash,
    createdAt: now,
  });
  return { stored: true };
}
