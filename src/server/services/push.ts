import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { sendNotification, setVapidDetails } from "web-push";
import type { Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { notification, pushSubscription } from "@/server/db/schema";
import { ValidationError } from "./errors";

/**
 * Web Push: browsers subscribe per user; each in-app notice is also sent to the desktop so it
 * reaches people with RuyaFlow closed. Payloads carry only the notice's own text and link.
 */

export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string | null;
};

export function pushConfigured() {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

let configured = false;
function configure() {
  if (configured) return true;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  setVapidDetails(process.env.VAPID_SUBJECT ?? "mailto:admin@localhost", pub, priv);
  configured = true;
  return true;
}

export async function savePushSubscription(ctx: Ctx, input: PushSubscriptionInput) {
  let url: URL;
  try {
    url = new URL(input.endpoint);
  } catch {
    throw new ValidationError("Invalid push endpoint");
  }
  if (url.protocol !== "https:") throw new ValidationError("Invalid push endpoint");
  const values = {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    endpoint: input.endpoint,
    p256dh: input.keys.p256dh,
    auth: input.keys.auth,
    userAgent: input.userAgent?.slice(0, 300) ?? null,
    updatedAt: new Date(),
  };
  // One browser = one endpoint; re-subscribing (or another person on the same browser) takes it over.
  await db
    .insert(pushSubscription)
    .values(values)
    .onConflictDoUpdate({ target: pushSubscription.endpoint, set: values });
}

export async function removePushSubscription(ctx: Ctx, endpoint: string) {
  await db
    .delete(pushSubscription)
    .where(
      and(
        eq(pushSubscription.organizationId, ctx.organizationId),
        eq(pushSubscription.userId, ctx.userId),
        eq(pushSubscription.endpoint, endpoint),
      ),
    );
}

export async function hasPushSubscription(ctx: Ctx) {
  const row = await db.query.pushSubscription.findFirst({
    columns: { id: true },
    where: and(
      eq(pushSubscription.organizationId, ctx.organizationId),
      eq(pushSubscription.userId, ctx.userId),
    ),
  });
  return !!row;
}

type Sender = (
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
) => Promise<unknown>;

const defaultSender: Sender = (sub, payload) =>
  sendNotification(sub, payload, { TTL: 60 * 60, urgency: "high" });

/**
 * Send stored notices to every subscribed browser of their recipient. Returns how many notices
 * were found; 0 means the inserting transaction hasn't committed (or rolled back).
 */
export async function deliverPush(notificationIds: string[], send: Sender = defaultSender) {
  if (send === defaultSender && !configure()) return 0;
  const rows = await db
    .select()
    .from(notification)
    .where(and(inArray(notification.id, notificationIds), isNull(notification.pushedAt)));
  for (const n of rows) {
    const subs = await db
      .select()
      .from(pushSubscription)
      .where(
        and(
          eq(pushSubscription.organizationId, n.organizationId),
          eq(pushSubscription.userId, n.userId),
        ),
      );
    const payload = JSON.stringify({
      id: n.id,
      title: n.title,
      body: n.body,
      href: n.href ?? "/",
      canStart: n.startTarget !== null,
      // Idle warnings and stops stay on screen, and replace each other instead of piling up.
      sticky: n.kind.startsWith("timer.idle"),
      tag: n.kind.startsWith("timer.idle") ? "ruyaflow-idle" : null,
    });
    for (const s of subs) {
      try {
        await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
        await db
          .update(pushSubscription)
          .set({ lastSuccessAt: new Date() })
          .where(eq(pushSubscription.id, s.id));
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // Gone / not found: the browser unsubscribed or the endpoint expired.
        if (status === 404 || status === 410)
          await db.delete(pushSubscription).where(eq(pushSubscription.id, s.id));
      }
    }
    await db.update(notification).set({ pushedAt: new Date() }).where(eq(notification.id, n.id));
  }
  return rows.length;
}
