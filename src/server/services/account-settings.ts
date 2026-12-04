import "server-only";
import { eq } from "drizzle-orm";
import type { Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { account } from "@/server/db/schema";
import { idleStopMs } from "@/lib/time";
import { idleWarnAfterMs } from "./timers";

/** What the settings page needs about the caller's own account. Never returns secrets. */
export async function getMyAccountSettings(ctx: Ctx) {
  const rows = await db
    .select({ providerId: account.providerId })
    .from(account)
    .where(eq(account.userId, ctx.userId));
  const providers = new Set(rows.map((r) => r.providerId));
  const idleMs = idleStopMs();
  const warnMs = idleWarnAfterMs(idleMs);
  return {
    hasPassword: providers.has("credential"),
    hasGoogle: providers.has("google"),
    idleStopMinutes: Math.round(idleMs / 60_000),
    idleWarnMinutes: warnMs === null ? null : Math.round(warnMs / 60_000),
  };
}

export type MyAccountSettings = Awaited<ReturnType<typeof getMyAccountSettings>>;
