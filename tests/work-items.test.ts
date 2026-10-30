import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { type Ctx, ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, projectMember, workItem } from "@/server/db/schema";
import { ValidationError } from "@/server/services/errors";
import { getPageDetail } from "@/server/services/pages";
import { addWorkItem, removeWorkItem, setWorkItemState } from "@/server/services/work-items";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

let orgId: string;
let projectId: string;
let dev: Ctx;
let designer: Ctx;
let client: Ctx;

beforeAll(async () => {
  orgId = await makeOrg("tasks");
  projectId = (await makeProject(orgId)).id;
  dev = await makeUser(orgId, "developer");
  designer = await makeUser(orgId, "designer");
  client = await makeUser(orgId, "client_reviewer");
  await db.insert(projectMember).values(
    (
      [
        [dev, "developer"],
        [designer, "designer"],
        [client, "client_reviewer"],
      ] as const
    ).map(([c, role]) => ({ organizationId: orgId, projectId, userId: c.userId, role })),
  );
});

describe("development tasks", () => {
  it("progress is done/total of ticked tasks, with exclusions listed apart", async () => {
    const p = await makePage(orgId, projectId, { stage: "development" });
    const hero = await addWorkItem(dev, p.id, { title: "Hero section", type: "frontend" });
    await addWorkItem(dev, p.id, { title: "Enquiry form API", type: "backend" });
    const news = await addWorkItem(dev, p.id, { title: "Newsletter", type: "integration" });
    await setWorkItemState(dev, hero.id, "done");
    await setWorkItemState(dev, news.id, "excluded", "Client dropped the newsletter");

    const detail = await getPageDetail(dev, p.id);
    expect(detail.can.workItems).toBe(true);
    expect(detail.measures.implementation).toMatchObject({ done: 1, total: 2, excluded: 1 });
    expect(detail.evidence?.workItems.map((w) => w.title)).toEqual([
      "Hero section",
      "Enquiry form API",
      "Newsletter",
    ]);
  });

  it("only the implementation side can manage tasks", async () => {
    const p = await makePage(orgId, projectId);
    await expect(
      addWorkItem(designer, p.id, { title: "x", type: "frontend" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      addWorkItem(client, p.id, { title: "x", type: "frontend" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const w = await addWorkItem(dev, p.id, { title: "Footer", type: "frontend" });
    await expect(setWorkItemState(designer, w.id, "done")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(removeWorkItem(client, w.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getPageDetail(designer, p.id)).can.workItems).toBe(false);
  });

  it("needs a title, and a reason to exclude", async () => {
    const p = await makePage(orgId, projectId);
    await expect(addWorkItem(dev, p.id, { title: "  ", type: "frontend" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    const w = await addWorkItem(dev, p.id, { title: "Map embed", type: "integration" });
    await expect(setWorkItemState(dev, w.id, "excluded")).rejects.toBeInstanceOf(ValidationError);
    await expect(setWorkItemState(dev, w.id, "excluded", "   ")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("audits add, tick and remove", async () => {
    const p = await makePage(orgId, projectId);
    const w = await addWorkItem(dev, p.id, { title: "Gallery", type: "frontend" });
    await setWorkItemState(dev, w.id, "excluded", "Out of phase 1");
    await removeWorkItem(dev, w.id);
    expect(await db.query.workItem.findFirst({ where: eq(workItem.id, w.id) })).toBeUndefined();
    const events = await db
      .select({ action: auditEvent.action, reason: auditEvent.reason, actorId: auditEvent.actorId })
      .from(auditEvent)
      .where(and(eq(auditEvent.organizationId, orgId), eq(auditEvent.entityId, w.id)));
    expect(events.map((e) => e.action).sort()).toEqual([
      "work_item.add",
      "work_item.remove",
      "work_item.update",
    ]);
    expect(events.find((e) => e.action === "work_item.update")?.reason).toBe("Out of phase 1");
    expect(events.every((e) => e.actorId === dev.userId)).toBe(true);
  });
});
