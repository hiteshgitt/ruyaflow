import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, notification, page, projectMember } from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import {
  getStatusReport,
  listMyStatusReports,
  listStatusReports,
  previewStatusReport,
  publishStatusReport,
} from "@/server/services/status-reports";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

let orgId: string;
let ba: Ctx;
let dev: Ctx;
let client: Ctx;
const now = new Date("2026-12-17T12:00:00Z");
const week = "2026-12-14";

async function setup() {
  const p = await makeProject(orgId);
  for (const c of [ba, dev, client])
    await db
      .insert(projectMember)
      .values({ organizationId: orgId, projectId: p.id, userId: c.userId, role: c.role });
  const pg = await makePage(orgId, p.id, { stage: "qa", dueDate: "2026-12-15", name: "Pricing" });
  return { projectId: p.id, pageId: pg.id };
}

beforeAll(async () => {
  orgId = await makeOrg("status-reports");
  ba = await makeUser(orgId, "business_analyst");
  dev = await makeUser(orgId, "developer");
  client = await makeUser(orgId, "client_reviewer");
});

describe("weekly status reports", () => {
  it("previews for the team, publishes a frozen snapshot and notifies the client", async () => {
    const { projectId, pageId } = await setup();
    const preview = await previewStatusReport(dev, projectId, week, now);
    expect(preview.progress.byStage.qa).toBe(1);
    expect(preview.ahead.overdue.map((p) => p.name)).toEqual(["Pricing"]);

    const { id, recipients } = await publishStatusReport(
      ba,
      projectId,
      week,
      " All on track ",
      now,
    );
    expect(recipients).toBe(1);
    const [n] = await db
      .select()
      .from(notification)
      .where(and(eq(notification.organizationId, orgId), eq(notification.userId, client.userId)));
    expect(n?.kind).toBe("status_report.published");
    expect(n?.href).toBe(`/review/reports/${id}`);
    const [audit] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.organizationId, orgId), eq(auditEvent.entityId, id)));
    expect(audit?.action).toBe("status_report.publish");

    // Later changes don't alter what the client was sent.
    await db.update(page).set({ stage: "done" }).where(eq(page.id, pageId));
    const seen = await getStatusReport(client, id);
    expect(seen.note).toBe("All on track");
    expect(seen.report.progress.byStage.qa).toBe(1);
    expect(seen.internal).toBe(false);
    expect((await listStatusReports(client, projectId)).map((r) => r.id)).toEqual([id]);
    expect((await listMyStatusReports(client)).some((r) => r.id === id)).toBe(true);
  });

  it("only the BA or PM publishes, for a real week, and clients can't preview", async () => {
    const { projectId } = await setup();
    await expect(publishStatusReport(dev, projectId, week, null, now)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      publishStatusReport(ba, projectId, "2026-12-15", null, now),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      publishStatusReport(ba, projectId, "2026-12-21", null, now),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(previewStatusReport(client, projectId, week, now)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("is tenant scoped", async () => {
    const { projectId } = await setup();
    const { id } = await publishStatusReport(ba, projectId, week, null, now);
    const other = await makeOrg("status-reports-other");
    const outsider = await makeUser(other, "org_admin");
    await expect(getStatusReport(outsider, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listStatusReports(outsider, projectId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(publishStatusReport(outsider, projectId, week, null, now)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(await listMyStatusReports(outsider)).toEqual([]);
  });
});
