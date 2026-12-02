import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { notification, projectMember, workItem } from "@/server/db/schema";
import { deliverEstimateWarning } from "@/server/jobs/estimate-warning";
import { addWorkItem, setWorkItemEstimate, startWorkItem } from "@/server/services/work-items";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

let orgId: string;
let projectId: string;
let dev: Ctx;
let lead: Ctx;

beforeAll(async () => {
  process.env.RUYAFLOW_DISABLE_JOBS = "1";
  orgId = await makeOrg("estwarn");
  projectId = (await makeProject(orgId, { baselineApproved: true })).id;
  dev = await makeUser(orgId, "developer");
  lead = await makeUser(orgId, "developer");
  await db.insert(projectMember).values([
    { organizationId: orgId, projectId, userId: dev.userId, role: "developer" },
    {
      organizationId: orgId,
      projectId,
      userId: lead.userId,
      role: "developer",
      isLead: true,
    },
  ]);
});

describe("estimate warning delivery", () => {
  it("notifies the worker and the lead once for the current estimate", async () => {
    const p = await makePage(orgId, projectId, { stage: "development" });
    const w = await addWorkItem(dev, p.id, { title: "Forms", type: "frontend" });
    await setWorkItemEstimate(dev, w.id, 120);
    await startWorkItem(dev, w.id);
    const row = await db.query.workItem.findFirst({ where: eq(workItem.id, w.id) });
    if (!row?.estimateSetAt) throw new Error("missing estimate");

    await deliverEstimateWarning({
      organizationId: orgId,
      workItemId: w.id,
      userId: dev.userId,
      estimateSetAt: row.estimateSetAt.toISOString(),
    });

    const notices = await db
      .select()
      .from(notification)
      .where(eq(notification.organizationId, orgId));
    const warn = notices.filter((n) => n.kind === "work_item.estimate_warning");
    expect(warn.map((n) => n.userId).sort()).toEqual([dev.userId, lead.userId].sort());

    // Idempotent: second delivery with same estimate does not duplicate.
    const before = warn.length;
    await deliverEstimateWarning({
      organizationId: orgId,
      workItemId: w.id,
      userId: dev.userId,
      estimateSetAt: row.estimateSetAt.toISOString(),
    });
    const after = await db
      .select()
      .from(notification)
      .where(eq(notification.organizationId, orgId));
    expect(after.filter((n) => n.kind === "work_item.estimate_warning")).toHaveLength(before);
  });
});
