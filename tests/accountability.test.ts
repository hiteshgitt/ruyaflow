import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { page, projectMember } from "@/server/db/schema";
import { getProjectAccountability } from "@/server/services/accountability";
import { reportDefect } from "@/server/services/defects";
import { NotFoundError } from "@/server/services/errors";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

let orgId: string;
let pm: Ctx;
let dev: Ctx;
let qa: Ctx;
let client: Ctx;

beforeAll(async () => {
  orgId = await makeOrg("accountability");
  pm = await makeUser(orgId, "project_manager");
  dev = await makeUser(orgId, "developer");
  qa = await makeUser(orgId, "qa");
  client = await makeUser(orgId, "client_reviewer");
});

describe("project accountability", () => {
  it("lists what is waiting on each team member, from recorded assignments", async () => {
    const p = await makeProject(orgId);
    for (const c of [pm, dev, qa, client])
      await db
        .insert(projectMember)
        .values({ organizationId: orgId, projectId: p.id, userId: c.userId, role: c.role });
    const pg = await makePage(orgId, p.id, { stage: "development", dueDate: "2026-01-01" });
    await db
      .update(page)
      .set({ developerId: dev.userId, qaId: qa.userId })
      .where(eq(page.id, pg.id));
    const bug = await reportDefect(qa, pg.id, { title: "Hero broken", severity: "major" });
    const { assignDefect } = await import("@/server/services/defects");
    await assignDefect(pm, bug.id, dev.userId);

    const acc = await getProjectAccountability(dev, p.id, new Date("2026-12-17T10:00:00Z"));
    const d = acc.people.find((x) => x.userId === dev.userId);
    expect(d?.items.map((i) => [i.kind, i.overdue])).toEqual(
      expect.arrayContaining([
        ["step", true],
        ["bug", true],
      ]),
    );
    expect(d?.counts.severeBugs).toBe(1);
    expect(acc.people.some((x) => x.userId === client.userId)).toBe(false);
    // A developer may see the team view, but not other people's running timers.
    expect(acc.showsTimers).toBe(false);
    expect((await getProjectAccountability(pm, p.id)).showsTimers).toBe(true);
  });

  it("is internal only and tenant scoped", async () => {
    const p = await makeProject(orgId);
    await db.insert(projectMember).values({
      organizationId: orgId,
      projectId: p.id,
      userId: client.userId,
      role: "client_reviewer",
    });
    await expect(getProjectAccountability(client, p.id)).rejects.toBeInstanceOf(ForbiddenError);
    const other = await makeOrg("accountability-other");
    const outsider = await makeUser(other, "org_admin");
    await expect(getProjectAccountability(outsider, p.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
