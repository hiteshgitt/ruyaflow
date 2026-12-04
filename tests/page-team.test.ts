import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { type Ctx, ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  notification,
  page,
  pageAssignee,
  projectMember,
  workItemSession,
} from "@/server/db/schema";
import { myProjectRole, projectCtx } from "@/server/services/access";
import { addPageAssignee, assignPageRole, removePageAssignee } from "@/server/services/assignments";
import { ValidationError } from "@/server/services/errors";
import { transitionPage } from "@/server/services/gates";
import { getPageDetail, listPages } from "@/server/services/pages";
import { addProjectMember, listProjectMembers } from "@/server/services/projects";
import { getStageWork, listMyWork, startTimer } from "@/server/services/timers";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

let orgId: string;
let projectId: string;
let pm: Ctx;

async function member(role: "developer" | "qa" | "designer", c?: Ctx) {
  const who = c ?? (await makeUser(orgId, role));
  await db
    .insert(projectMember)
    .values({ organizationId: orgId, projectId, userId: who.userId, role });
  return who;
}

async function notices(userId: string, kind: string) {
  return db.query.notification.findMany({
    where: and(eq(notification.userId, userId), eq(notification.kind, kind)),
  });
}

beforeAll(async () => {
  process.env.RUYAFLOW_DISABLE_JOBS = "1";
  orgId = await makeOrg("page-team");
  projectId = (await makeProject(orgId, { baselineApproved: true })).id;
  pm = await makeUser(orgId, "project_manager");
});

describe("more than one developer on a page", () => {
  it("both developers get the hand-over, can time the page and see it in their work", async () => {
    const dev1 = await member("developer");
    const dev2 = await member("developer");
    const qa = await member("qa");
    const p = await makePage(orgId, projectId, {
      stage: "qa",
      developerId: dev1.userId,
      qaId: qa.userId,
    });
    await addPageAssignee(pm, p.id, "developer", dev2.userId);
    expect((await notices(dev2.userId, "page.assigned"))[0]?.title).toMatch(
      /^You're also a developer on /,
    );

    // QA sends it back: both developers are told, each with a one-click timer.
    const r = await transitionPage(pm, p.id, "development", { reason: "Footer broken" });
    expect(r.ok).toBe(true);
    for (const d of [dev1, dev2]) {
      const [n] = await notices(d.userId, "page.sent_back");
      expect(n?.startTarget).toEqual({ kind: "stage", pageId: p.id });
      expect((await listMyWork(d)).some((w) => w.pageId === p.id)).toBe(true);
    }

    // Both can run the development timer at the same time.
    await startTimer(dev1, { kind: "stage", pageId: p.id });
    await startTimer(dev2, { kind: "stage", pageId: p.id });
    const open = await db
      .select()
      .from(workItemSession)
      .where(and(eq(workItemSession.pageId, p.id), isNull(workItemSession.endedAt)));
    expect(open.map((s) => s.userId).sort()).toEqual([dev1.userId, dev2.userId].sort());

    const work = await getStageWork(dev2, await projectCtx(dev2, projectId), p.id);
    expect(work.canTime).toBe(true);
    expect(work.holderName?.split(", ")).toHaveLength(2);

    // The panel and the register show the extra developer.
    const detail = await getPageDetail(pm, p.id);
    expect(detail.alsoOnPage?.developer.map((x) => x.id)).toEqual([dev2.userId]);
    const row = (await listPages(pm, projectId)).find((x) => x.id === p.id);
    expect(row?.alsoAssigned?.developer).toEqual([dev2.userId]);

    // Taking them off stops their running timer there.
    await removePageAssignee(pm, p.id, "developer", dev2.userId);
    const mine = await db.query.workItemSession.findFirst({
      where: and(eq(workItemSession.pageId, p.id), eq(workItemSession.userId, dev2.userId)),
    });
    expect(mine?.endReason).toBe("reassign");
    expect((await getPageDetail(pm, p.id)).alsoOnPage?.developer).toEqual([]);
  });

  it("checks the role, refuses the main holder twice, and limits who can add", async () => {
    const dev = await member("developer");
    const qa = await member("qa");
    const other = await member("developer");
    const p = await makePage(orgId, projectId, { stage: "development", developerId: dev.userId });
    await expect(addPageAssignee(pm, p.id, "developer", qa.userId)).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(addPageAssignee(pm, p.id, "developer", dev.userId)).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(addPageAssignee(qa, p.id, "developer", other.userId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("promoting an extra developer to main removes the duplicate row", async () => {
    const a = await member("developer");
    const b = await member("developer");
    const p = await makePage(orgId, projectId, { stage: "development", developerId: a.userId });
    await addPageAssignee(pm, p.id, "developer", b.userId);
    await assignPageRole(pm, p.id, "developer", b.userId);
    const rows = await db.select().from(pageAssignee).where(eq(pageAssignee.pageId, p.id));
    expect(rows).toEqual([]);
  });
});

describe("a PM who is also the page's developer", () => {
  it("gets the development timer, the page in their work and their project role", async () => {
    const pmDev = await makeUser(orgId, "project_manager");
    await member("developer", pmDev);
    const p = await makePage(orgId, projectId, { stage: "design" });
    await assignPageRole(pm, p.id, "developer", pmDev.userId);
    expect(await myProjectRole(pmDev, projectId)).toBe("developer");
    expect(await myProjectRole(pm, projectId)).toBeNull();

    await db.update(page).set({ stage: "development" }).where(eq(page.id, p.id));

    expect((await getStageWork(pmDev, await projectCtx(pmDev, projectId), p.id)).canTime).toBe(
      true,
    );
    expect((await listMyWork(pmDev)).some((w) => w.pageId === p.id)).toBe(true);
    await startTimer(pmDev, { kind: "stage", pageId: p.id });
    const s = await db.query.workItemSession.findFirst({
      where: and(eq(workItemSession.pageId, p.id), isNull(workItemSession.endedAt)),
    });
    expect(s?.userId).toBe(pmDev.userId);
  });
});

describe("an org admin who also develops on a project", () => {
  it("can be added as the project's developer, then takes the slot and the timer", async () => {
    const admin = await makeUser(orgId, "org_admin");
    const before = await listProjectMembers(pm, projectId);
    expect(before.candidates.some((c) => c.userId === admin.userId)).toBe(true);

    await addProjectMember(pm, projectId, admin.userId, "developer");
    expect(await myProjectRole(admin, projectId)).toBe("developer");

    const p = await makePage(orgId, projectId, { stage: "development" });
    await assignPageRole(pm, p.id, "developer", admin.userId);
    expect((await getStageWork(admin, await projectCtx(admin, projectId), p.id)).canTime).toBe(
      true,
    );
    await startTimer(admin, { kind: "stage", pageId: p.id });
    expect((await listMyWork(admin)).some((w) => w.pageId === p.id)).toBe(true);
  });
});
