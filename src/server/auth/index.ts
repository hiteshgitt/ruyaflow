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
  advanced: { database: { generateId: () => crypto.randomUUID() } },
  emailAndPassword: { enabled: true, minPasswordLength: 12 },
  plugins: [
    organization({
      ac,
      roles,
      creatorRole: "org_admin",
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

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
