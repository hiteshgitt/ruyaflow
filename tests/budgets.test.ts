import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  auditEvent,
  importedTime,
  notification,
  projectMember,
  workItem,
  workItemSession,
} from "@/server/db/schema";
import { getProjectBudget, sendBudgetAlerts, setProjectBudget } from "@/server/services/budgets";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

vi.mock("@/server/mailer", () => ({ sendMail: vi.fn(async () => {}) }));

const H = 3_600_000;
const now = new Date("2026-12-16T12:00:00Z");
let orgId: string;
let pm: Ctx;
let ba: Ctx;
let dev: Ctx;

async function setup() {
  const p = await makeProject(orgId);
  for (const c of [ba, dev])
    await db
      .insert(projectMember)
      .values({ organizationId: orgId, projectId: p.id, userId: c.userId, role: c.role });
  const pg = await makePage(orgId, p.id);
  const [task] = await db
    .insert(workItem)
    .values({ organizationId: orgId, pageId: pg.id, title: "Build hero", type: "design" })
    .returning();
  if (!task) throw new Error("task insert failed");
  const session = (start: string, hours: number, extra = {}) => ({
    organizationId: orgId,
    pageId: pg.id,
    kind: "task" as const,
    workItemId: task.id,
    userId: dev.userId,
    startedAt: new Date(start),
    endedAt: new Date(new Date(start).getTime() + hours * H),
    ...extra,
  });
  await db
    .insert(workItemSession)
    .values([
      session("2026-12-02T09:00:00Z", 4, { verifiedMs: 3 * H }),
      session("2026-12-03T09:00:00Z", 1, { manual: true }),
      session("2026-11-10T09:00:00Z", 10),
    ]);
  await db.insert(importedTime).values({
    organizationId: orgId,
    projectId: p.id,
    personName: "Freelancer",
    minutes: 120,
    startedOn: "2026-12-05",
    source: "csv",
  });
  return p.id;
}

beforeAll(async () => {
  orgId = await makeOrg("budgets");
  pm = await makeUser(orgId, "project_manager");
  ba = await makeUser(orgId, "business_analyst");
  dev = await makeUser(orgId, "developer");
});

describe("project budgets", () => {
  it("reports recorded time against a retainer, and the PM's changes are audited", async () => {
    const projectId = await setup();
    const empty = await getProjectBudget(pm, projectId, now);
    expect(empty.summary.state).toBe("no_budget");
    expect(empty.summary.used.ms).toBe(17 * H);

    await setProjectBudget(pm, projectId, { kind: "retainer", hours: 8, alertPercent: 80 });
    const r = await getProjectBudget(ba, projectId, now);
    expect(r.summary.used).toEqual({
      ms: 7 * H,
      verifiedMs: 3 * H,
      manualMs: 1 * H,
      importedMs: 2 * H,
    });
    expect(r.summary.state).toBe("near_limit");
    expect(r.summary.months.at(-2)).toMatchObject({ month: "2026-11", overBudget: true });
    expect(r.summary.byPerson.map((p) => [p.id, p.ms / H])).toEqual([
      [dev.userId, 5],
      ["name:Freelancer", 2],
    ]);
    expect(r.canEdit).toBe(false);

    await setProjectBudget(pm, projectId, {
      kind: "fixed",
      hours: 40,
      alertPercent: 90,
      note: "SOW-12",
    });
    const f = await getProjectBudget(pm, projectId, now);
    expect(f.summary.state).toBe("on_track");
    expect(f.summary.remainingMs).toBe(23 * H);
    expect(f.note).toBe("SOW-12");
    expect(f.canEdit).toBe(true);

    await setProjectBudget(pm, projectId, null);
    expect((await getProjectBudget(pm, projectId, now)).summary.budget).toBeNull();
    const audits = await db
      .select({ after: auditEvent.after })
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.organizationId, orgId),
          eq(auditEvent.action, "project.budget"),
          eq(auditEvent.entityId, projectId),
        ),
      );
    expect(audits).toHaveLength(3);
  });

  it("only the PM edits, the team without time access can't see it, and input is checked", async () => {
    const projectId = await setup();
    await expect(
      setProjectBudget(ba, projectId, { kind: "fixed", hours: 10, alertPercent: 80 }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getProjectBudget(dev, projectId, now)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      setProjectBudget(pm, projectId, { kind: "fixed", hours: 0, alertPercent: 80 }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      setProjectBudget(pm, projectId, { kind: "fixed", hours: 10, alertPercent: 0 }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("is tenant scoped", async () => {
    const projectId = await setup();
    const other = await makeOrg("budgets-other");
    const outsider = await makeUser(other, "org_admin");
    await expect(getProjectBudget(outsider, projectId, now)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      setProjectBudget(outsider, projectId, { kind: "fixed", hours: 10, alertPercent: 80 }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("budget alerts", () => {
  async function alertsFor(projectId: string) {
    return db
      .select({ title: notification.title, userId: notification.userId, href: notification.href })
      .from(notification)
      .where(
        and(
          eq(notification.organizationId, orgId),
          eq(notification.kind, "budget.alert"),
          eq(notification.href, `/projects/${projectId}/budget`),
        ),
      );
  }

  it("tells the PM once at the alert level, again when over, and re-arms on change", async () => {
    const projectId = await setup();
    await db
      .insert(projectMember)
      .values({ organizationId: orgId, projectId, userId: pm.userId, role: "project_manager" });
    // 7 h this month against 8 h: near the limit.
    await setProjectBudget(pm, projectId, {
      kind: "retainer",
      hours: 8,
      alertPercent: 80,
    });
    await sendBudgetAlerts(now);
    await sendBudgetAlerts(now);
    let sent = await alertsFor(projectId);
    // pm set the budget and is the PM: one notice, deduplicated.
    expect(sent.map((n) => n.title)).toEqual([expect.stringMatching(/^Budget nearly used/)]);

    // Lower the budget below usage: re-armed, and now over.
    await setProjectBudget(pm, projectId, { kind: "retainer", hours: 6, alertPercent: 80 });
    await sendBudgetAlerts(now);
    await sendBudgetAlerts(now);
    sent = await alertsFor(projectId);
    expect(sent.map((n) => n.title).sort()).toEqual([
      expect.stringMatching(/^Budget nearly used/),
      expect.stringMatching(/^Over budget/),
    ]);
    const audits = await db
      .select({ after: auditEvent.after, actorType: auditEvent.actorType })
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.organizationId, orgId),
          eq(auditEvent.entityId, projectId),
          eq(auditEvent.action, "project.budget_alert"),
        ),
      );
    expect(audits.map((a) => a.actorType)).toEqual(["automation", "automation"]);

    // A new month re-arms a retainer: nothing used yet in January, so nothing is sent.
    await sendBudgetAlerts(new Date("2027-01-10T12:00:00Z"));
    expect(await alertsFor(projectId)).toHaveLength(2);
  });

  it("stays quiet within budget", async () => {
    const projectId = await setup();
    await setProjectBudget(pm, projectId, { kind: "fixed", hours: 100, alertPercent: 80 });
    await sendBudgetAlerts(now);
    expect(await alertsFor(projectId)).toEqual([]);
  });
});
