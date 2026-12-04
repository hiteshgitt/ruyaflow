import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/server/db";
import { notification, organization, user } from "@/server/db/schema";
import { sendMail } from "@/server/mailer";

type Mailer = (to: string, subject: string, html: string, text: string) => Promise<void>;

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function absolute(href: string | null) {
  const base = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  try {
    return new URL(href ?? "/projects", base).href;
  } catch {
    return new URL("/projects", base).href;
  }
}

/**
 * Email notices that hand work to someone. Each notice is claimed (emailed_at set) before
 * sending so a retry never mails twice; a failed send releases the claim and throws, so
 * pg-boss retries it. Returns how many of the ids exist: 0 = not committed yet.
 */
export async function deliverEmail(notificationIds: string[], send: Mailer = sendMail) {
  if (notificationIds.length === 0) return 0;
  const existing = await db
    .select({ id: notification.id })
    .from(notification)
    .where(inArray(notification.id, notificationIds));
  if (existing.length === 0) return 0;

  let failed: unknown = null;
  for (const { id } of existing) {
    const [claimed] = await db
      .update(notification)
      .set({ emailedAt: new Date() })
      .where(and(eq(notification.id, id), isNull(notification.emailedAt)))
      .returning();
    if (!claimed) continue; // already emailed
    const [to] = await db
      .select({ email: user.email, name: user.name, org: organization.name })
      .from(user)
      .innerJoin(organization, eq(organization.id, claimed.organizationId))
      .where(eq(user.id, claimed.userId));
    if (!to?.email) continue;

    const link = absolute(claimed.href);
    const action = claimed.startTarget ? "Open it and start your timer" : "Open in RuyaFlow";
    const html = [
      `<p>Hi ${escapeHtml(to.name)},</p>`,
      `<p><strong>${escapeHtml(claimed.title)}</strong></p>`,
      claimed.body ? `<p>${escapeHtml(claimed.body)}</p>` : "",
      `<p><a href="${escapeHtml(link)}">${action}</a></p>`,
      `<p style="color:#5E5B54;font-size:12px">You get this because work was handed to you in ${escapeHtml(to.org)} on RuyaFlow.</p>`,
    ].join("");
    const text = [
      `Hi ${to.name},`,
      "",
      claimed.title,
      claimed.body ?? "",
      "",
      `${action}: ${link}`,
    ].join("\n");
    try {
      await send(to.email, `${claimed.title} · RuyaFlow`, html, text);
    } catch (e) {
      await db.update(notification).set({ emailedAt: null }).where(eq(notification.id, id));
      failed = e;
    }
  }
  if (failed) throw failed;
  return existing.length;
}
