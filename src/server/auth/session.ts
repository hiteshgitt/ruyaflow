import "server-only";
import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/server/db";
import { member, organization } from "@/server/db/schema";
import { ROLES, type Role } from "@/server/db/schema/enums";
import { auth } from "./index";
import type { Ctx } from "./permissions";

export type SessionUser = { id: string; name: string; email: string; image: string | null };

/**
 * Data-access-layer entry point: resolves the signed-in user, active organization and role.
 * Reads request headers → callers must render inside <Suspense>.
 */
export const getCtx = cache(
  async (): Promise<{ ctx: Ctx; user: SessionUser; org: { id: string; name: string } }> => {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) redirect("/login");

    const orgId = session.session.activeOrganizationId;
    const membership = orgId
      ? await db.query.member.findFirst({
          where: and(eq(member.organizationId, orgId), eq(member.userId, session.user.id)),
        })
      : await db.query.member.findFirst({ where: eq(member.userId, session.user.id) });
    if (!membership) redirect("/onboarding");

    const role = (ROLES as readonly string[]).includes(membership.role)
      ? (membership.role as Role)
      : "viewer";

    const org = await db.query.organization.findFirst({
      columns: { id: true, name: true },
      where: eq(organization.id, membership.organizationId),
    });
    if (!org) redirect("/onboarding");

    return {
      org,
      ctx: { userId: session.user.id, organizationId: membership.organizationId, role },
      user: {
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        image: session.user.image ?? null,
      },
    };
  },
);
