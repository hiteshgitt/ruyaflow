import { randomUUID } from "node:crypto";
import type { Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { member, organization, page, project, user } from "@/server/db/schema";
import type { Role, Stage } from "@/server/db/schema/enums";

/** Isolated org per test file — rows are namespaced by random ids, so files can run in parallel. */
export async function makeOrg(label: string) {
  const orgId = randomUUID();
  await db
    .insert(organization)
    .values({ id: orgId, name: label, slug: `${label}-${orgId.slice(0, 8)}` });
  return orgId;
}

export async function makeUser(organizationId: string, role: Role): Promise<Ctx> {
  const userId = randomUUID();
  await db
    .insert(user)
    .values({ id: userId, name: `${role} ${userId.slice(0, 4)}`, email: `${userId}@test.local` });
  await db.insert(member).values({ id: randomUUID(), organizationId, userId, role });
  return { userId, organizationId, role };
}

export async function makeProject(
  organizationId: string,
  opts: { baselineApproved?: boolean } = {},
) {
  const [p] = await db
    .insert(project)
    .values({
      organizationId,
      name: "Site",
      baselineApprovedAt: opts.baselineApproved ? new Date() : null,
    })
    .returning();
  if (!p) throw new Error("project insert failed");
  return p;
}

let seq = 0;
export async function makePage(
  organizationId: string,
  projectId: string,
  values: Partial<typeof page.$inferInsert> & { stage?: Stage } = {},
) {
  const [p] = await db
    .insert(page)
    .values({
      organizationId,
      projectId,
      key: `PG-${String(++seq).padStart(3, "0")}`,
      name: "Home",
      ...values,
    })
    .returning();
  if (!p) throw new Error("page insert failed");
  return p;
}
