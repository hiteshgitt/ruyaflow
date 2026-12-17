import { beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, page, projectMember } from "@/server/db/schema";
import { getDeliveryInsights } from "@/server/services/delivery-insights";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";
import { eq } from "drizzle-orm";

const D = 86_400_000;
let orgId: string;
let pm: Ctx;
let dev: Ctx;

async function move(pageId: string, projectId: string, from: string, to: string, at: Date) {
  await db.insert(auditEvent).values({
    organizationId: orgId,
    actorType: "user",
    actorId: pm.userId,
    entity: "page",
    entityId: pageId,
    action: from === "qa" && to === "development" ? "stage.rework" : "stage.advance",
    projectId,
    pageId,
    before: { stage: from },
    after: { stage: to },
    createdAt: at,
  });
}

beforeAll(async () => {
  orgId = await makeOrg("insights");
  pm = await makeUser(orgId, "project_manager");
  dev = await makeUser(orgId, "developer");
});

describe("delivery insights", () => {
  it("builds per-project and overall measures from recorded stage moves", async () => {
    const p = await makeProject(orgId);
    await db
      .insert(projectMember)
      .values({ organizationId: orgId, projectId: p.id, userId: dev.userId, role: "developer" });
    const start = new Date(Date.now() - 30 * D);
    const pg = await makePage(orgId, p.id, { stage: "done" });
    await db.update(page).set({ createdAt: start }).where(eq(page.id, pg.id));
    const at = (d: number) => new Date(start.getTime() + d * D);
    await move(pg.id, p.id, "design", "development", at(2));
    await move(pg.id, p.id, "development", "qa", at(4));
    await move(pg.id, p.id, "qa", "development", at(5));
    await move(pg.id, p.id, "development", "qa", at(6));
    await move(pg.id, p.id, "qa", "internal_review", at(7));
    await move(pg.id, p.id, "internal_review", "done", at(8));
    await makePage(orgId, p.id);

    const { projects, overall } = await getDeliveryInsights(pm);
    const row = projects.find((r) => r.id === p.id);
    expect(row?.insights.pages).toEqual({ total: 2, done: 1 });
    expect(row?.insights.cycleDays.value).toBeCloseTo(8, 5);
    expect(row?.insights.reworkRate).toEqual({ value: 1, n: 1, of: 1 });
    expect(row?.insights.firstPassQa).toEqual({ value: 0, n: 0, of: 1 });
    expect(row?.insights.stageDays.development.value).toBeCloseTo(3, 5);
    expect(overall?.pages.total).toBeGreaterThanOrEqual(2);
  });

  it("is limited to people who see team reports, within their own org", async () => {
    expect(await getDeliveryInsights(dev)).toEqual({ projects: [], overall: null });
    const other = await makeOrg("insights-other");
    const outsider = await makeUser(other, "project_manager");
    const { projects } = await getDeliveryInsights(outsider);
    expect(projects).toEqual([]);
  });
});
