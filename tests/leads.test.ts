import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { leadSchema } from "@/lib/lead";
import { db } from "@/server/db";
import { lead } from "@/server/db/schema";
import { ValidationError } from "@/server/services/errors";
import { hashIp, submitLead } from "@/server/services/leads";

const base = {
  name: "Asha",
  email: "Asha@Agency.test",
  agency: "Pixel & Co",
  teamSize: "6-15" as const,
  startedAt: 0,
};
// Unique per run so parallel files and reruns never share a rate-limit bucket.
const ip = () => `10.0.${randomUUID()}`;

describe("book-a-demo leads", () => {
  it("stores a genuine request with a hashed IP, never the raw address", async () => {
    const addr = ip();
    expect(await submitLead({ ...base, message: "Hi" }, { ip: addr, elapsedMs: 9_000 })).toEqual({
      stored: true,
    });
    const rows = await db
      .select()
      .from(lead)
      .where(eq(lead.ipHash, hashIp(addr)));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.email).toBe("asha@agency.test");
    expect(rows[0]?.ipHash).not.toContain(addr);
  });

  it("silently drops honeypot submissions", async () => {
    const addr = ip();
    expect(
      await submitLead({ ...base, website: "spam.example" }, { ip: addr, elapsedMs: 9_000 }),
    ).toEqual({
      stored: false,
    });
    expect(
      await db
        .select()
        .from(lead)
        .where(eq(lead.ipHash, hashIp(addr))),
    ).toHaveLength(0);
  });

  it("rejects forms sent faster than a person could fill them", async () => {
    await expect(submitLead(base, { ip: ip(), elapsedMs: 400 })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("allows three requests per IP per hour", async () => {
    const addr = ip();
    const now = new Date();
    for (let i = 0; i < 3; i++) await submitLead(base, { ip: addr, elapsedMs: 9_000 }, now);
    await expect(submitLead(base, { ip: addr, elapsedMs: 9_000 }, now)).rejects.toBeInstanceOf(
      ValidationError,
    );
    // An hour later the window has moved on.
    const later = new Date(now.getTime() + 3_600_001);
    await expect(submitLead(base, { ip: addr, elapsedMs: 9_000 }, later)).resolves.toEqual({
      stored: true,
    });
  });

  it("validates the shared form schema", () => {
    expect(leadSchema.safeParse({ ...base, email: "nope" }).success).toBe(false);
    expect(leadSchema.safeParse({ ...base, teamSize: "huge" }).success).toBe(false);
    expect(leadSchema.safeParse(base).success).toBe(true);
  });
});
