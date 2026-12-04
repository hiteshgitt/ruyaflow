import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins/organization";
import { db } from "@/server/db";
import * as schema from "@/server/db/schema";
import { sendMail } from "@/server/mailer";
import { recordAudit } from "@/server/services/audit";
import { applyInvitedLead } from "@/server/services/team";
import { ac, roles } from "./access";

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "pg", schema }),
  advanced: {
    database: { generateId: () => crypto.randomUUID() },
    // Apache resolves the client IP from Cloudflare (mod_remoteip) and always overwrites
    // X-Real-IP with it, so the header is trustworthy for rate limiting.
    ipAddress: { ipAddressHeaders: ["x-real-ip"] },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    // Forgot password: a one-hour link by email; resetting signs the account out everywhere.
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    async sendResetPassword({ user, url }) {
      await sendMail(
        user.email,
        "Reset your RuyaFlow password",
        `<p>Hi ${escapeHtml(user.name)},</p><p><a href="${escapeHtml(url)}">Choose a new password</a></p><p>The link works for one hour. If you didn't ask to reset your password, ignore this email; your password stays the same.</p>`,
        `Choose a new RuyaFlow password (link works for one hour): ${url}\n\nIf you didn't ask for this, ignore this email.`,
      );
    },
  },
  // "Continue with Google": on only when the Google OAuth client is configured on the server.
  socialProviders: googleConfigured()
    ? {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID ?? "",
          clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
          prompt: "select_account",
        },
      }
    : undefined,
  account: {
    // Google confirms the address, so a Google sign-in with an existing account's email signs
    // into that account instead of failing or creating a second one.
    accountLinking: { enabled: true, trustedProviders: ["google"] },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    async sendVerificationEmail({ user, url }) {
      await sendMail(
        user.email,
        "Confirm your email for RuyaFlow",
        `<p>Hi ${escapeHtml(user.name)},</p><p><a href="${escapeHtml(url)}">Confirm your email address</a></p><p>If you didn't create a RuyaFlow account, ignore this email.</p>`,
        `Confirm your email address for RuyaFlow: ${url}`,
      );
    },
  },
  plugins: [
    organization({
      ac,
      roles,
      creatorRole: "org_admin",
      // Invitation IDs are visible to every member on the Team page, so accepting one must
      // prove the invitee owns the inbox; otherwise anyone could sign up with that email.
      requireEmailVerificationOnInvitation: true,
      async sendInvitationEmail({ id, email, organization, inviter }) {
        const url = `${process.env.BETTER_AUTH_URL}/accept-invitation/${id}`;
        await sendMail(
          email,
          `Join ${organization.name} on RuyaFlow`,
          `<p>${escapeHtml(inviter.user.name)} invited you to <strong>${escapeHtml(organization.name)}</strong>.</p><p><a href="${url}">Accept invitation</a></p>`,
          `${inviter.user.name} invited you to ${organization.name}: ${url}`,
        );
      },
      organizationHooks: {
        // Better Auth commits the membership itself, so the join is audited right after it.
        async afterAcceptInvitation({ invitation, member }) {
          await db.transaction(async (tx) => {
            await recordAudit(
              tx,
              { organizationId: member.organizationId, userId: member.userId },
              {
                entity: "member",
                entityId: member.id,
                action: "member.join",
                after: { userId: member.userId, role: member.role, invitationId: invitation.id },
              },
            );
            await applyInvitedLead(tx, invitation.id, member);
          });
        },
      },
    }),
    nextCookies(), // must stay last
  ],
});

export function googleConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
