import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { member, projectMember, workItemSession } from "@/server/db/schema";
import { NotFoundError } from "@/server/services/errors";
import {
  canSeeTeamTime,
  listTimeSessions,
  listWorkingNow,
  teamTimeProjects,
} from "@/server/services/team-time";
import { exportProjectTime } from "@/server/services/time-export";
import {
  idleWarnAfterMs,
  stopIdleSessions,
  startTimer,
  warnIdleSessions,
} from "@/server/services/timers";
import { idleStopMs } from "@/lib/time";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

const MIN = 60_000;

let orgId: string;
let projectId: string;
let pm: Ctx;
let ba: Ctx;
let qaLead: Ctx;
let qa: Ctx;
let dev: Ctx;

async function join(c: Ctx, role: Ctx["role"], isLead = false) {
  await db
    .insert(projectMember)
    .values({ organizationId: orgId, projectId, userId: c.userId, role, isLead });
}

beforeAll(async () => {
  process.env.RUYAFLOW_DISABLE_JOBS = "1";
  orgId = await makeOrg("team-time");
  projectId = (await makeProject(orgId, { baselineApproved: true })).id;
  pm = await makeUser(orgId, "project_manager");
  ba = await makeUser(orgId, "business_analyst");
  qaLead = await makeUser(orgId, "qa");
  qa = await makeUser(orgId, "qa");
  dev = await makeUser(orgId, "developer");
  await join(ba, "business_analyst");
  await join(qaLead, "qa", true);
  await join(qa, "qa");
  await join(dev, "developer");
});

afterEach(() => {
  delete process.env.IDLE_STOP_MINUTES;
});

describe("who can see team time", () => {
  it("PMs, BAs and leads can; other team members can't", async () => {
    expect(await canSeeTeamTime(pm, projectId)).toBe(true);
    expect(await canSeeTeamTime(ba, projectId)).toBe(true);
    expect(await canSeeTeamTime(qaLead, projectId)).toBe(true);
    expect(await canSeeTeamTime(qa, projectId)).toBe(false);
    expect(await canSeeTeamTime(dev, projectId)).toBe(false);
    await expect(
      exportProjectTime(dev, projectId, { view: "sessions", from: null, to: null }),
    ).rejects.toThrow(/team leads/);
  });

  it("an org-wide lead sees every project they belong to", async () => {
    const lead = await makeUser(orgId, "developer");
    await db.update(member).set({ isLead: true }).where(eq(member.userId, lead.userId));
    await join(lead, "developer");
    expect(await canSeeTeamTime(lead, projectId)).toBe(true);
    expect((await teamTimeProjects(lead)).map((p) => p.id)).toContain(projectId);
    expect(await teamTimeProjects(dev)).toEqual([]);
  });
});

describe("working now", () => {
  it("switching from Home to Badminton shows the person on Badminton only", async () => {
    const home = await makePage(orgId, projectId, { stage: "qa", qaId: qa.userId, name: "Home" });
    const badminton = await makePage(orgId, projectId, {
      stage: "qa",
      qaId: qa.userId,
      name: "Badminton",
    });
    await startTimer(qa, { kind: "stage", pageId: home.id });
    let live = (await listWorkingNow(pm, projectId)).filter((w) => w.userId === qa.userId);
    expect(live.map((w) => w.pageName)).toEqual(["Home"]);
    expect(live[0]?.item).toBe("QA testing work");

    await startTimer(qa, { kind: "stage", pageId: badminton.id });
    live = (await listWorkingNow(pm, projectId)).filter((w) => w.userId === qa.userId);
    expect(live.map((w) => w.pageName)).toEqual(["Badminton"]);

    const homeSession = await db.query.workItemSession.findFirst({
      where: eq(workItemSession.pageId, home.id),
    });
    expect(homeSession?.endReason).toBe("switch");
  });

  it("shows idle and no-signal timers honestly", async () => {
    const p = await makePage(orgId, projectId, { stage: "qa", qaId: qaLead.userId });
    await startTimer(qaLead, { kind: "stage", pageId: p.id });
    const now = new Date();
    await db
      .update(workItemSession)
      .set({
        startedAt: new Date(now.getTime() - 20 * MIN),
        lastHeartbeatAt: new Date(now.getTime() - 30_000),
        lastAliveAt: new Date(now.getTime() - 6 * MIN),
        activitySource: "system",
      })
      .where(eq(workItemSession.pageId, p.id));
    let w = (await listWorkingNow(pm, projectId, now)).find((x) => x.pageId === p.id);
    expect(w?.state).toBe("idle");

    await db
      .update(workItemSession)
      .set({ lastHeartbeatAt: new Date(now.getTime() - 10 * MIN) })
      .where(eq(workItemSession.pageId, p.id));
    w = (await listWorkingNow(pm, projectId, now)).find((x) => x.pageId === p.id);
    expect(w?.state).toBe("no_signal");
  });
});

describe("idle stop setting", () => {
  it("IDLE_STOP_MINUTES changes when a silent timer stops", async () => {
    expect(idleStopMs()).toBe(15 * MIN);
    process.env.IDLE_STOP_MINUTES = "1";
    expect(idleStopMs()).toBe(MIN);
    process.env.IDLE_STOP_MINUTES = "nonsense";
    expect(idleStopMs()).toBe(15 * MIN);

    const d = await makeUser(orgId, "designer");
    await join(d, "designer");
    const p = await makePage(orgId, projectId, { stage: "design", designerId: d.userId });
    await startTimer(d, { kind: "stage", pageId: p.id });
    const now = new Date();
    await db
      .update(workItemSession)
      .set({
        startedAt: new Date(now.getTime() - 5 * MIN),
        lastHeartbeatAt: new Date(now.getTime() - 2 * MIN),
        lastAliveAt: new Date(now.getTime() - 2 * MIN),
      })
      .where(eq(workItemSession.pageId, p.id));

    // 15 min default: still running after 2 silent minutes.
    await stopIdleSessions(now, { organizationId: orgId, userId: d.userId });
    let s = await db.query.workItemSession.findFirst({ where: eq(workItemSession.pageId, p.id) });
    expect(s?.endedAt).toBeNull();

    process.env.IDLE_STOP_MINUTES = "1";
    await stopIdleSessions(now, { organizationId: orgId, userId: d.userId });
    s = await db.query.workItemSession.findFirst({ where: eq(workItemSession.pageId, p.id) });
    expect(s?.endReason).toBe("idle");
    const notice = await db.query.notification.findFirst({
      where: (n, { and: a, eq: e }) => a(e(n.userId, d.userId), e(n.kind, "timer.idle_stop")),
    });
    expect(notice?.body).toContain("No activity for 1 minute,");
  });
});

describe("idle warning before the stop", () => {
  it("warns once per quiet spell, then the stop follows", async () => {
    expect(idleWarnAfterMs(30 * MIN)).toBe(25 * MIN);
    expect(idleWarnAfterMs(5 * MIN)).toBe(3 * MIN);
    expect(idleWarnAfterMs(MIN)).toBeNull();

    process.env.IDLE_STOP_MINUTES = "30";
    const d = await makeUser(orgId, "designer");
    await join(d, "designer");
    const p = await makePage(orgId, projectId, { stage: "design", designerId: d.userId });
    await startTimer(d, { kind: "stage", pageId: p.id });
    const now = new Date();
    const quietFor = async (ms: number) =>
      db
        .update(workItemSession)
        .set({
          startedAt: new Date(now.getTime() - 40 * MIN),
          lastAliveAt: new Date(now.getTime() - ms),
        })
        .where(eq(workItemSession.pageId, p.id));
    const scope = { organizationId: orgId, userId: d.userId };

    await quietFor(10 * MIN);
    expect(await warnIdleSessions(now, scope)).toBe(0);
    await quietFor(26 * MIN);
    expect(await warnIdleSessions(now, scope)).toBe(1);
    expect(await warnIdleSessions(now, scope)).toBe(0);
    const n = await db.query.notification.findFirst({
      where: (x, { and: a, eq: e }) => a(e(x.userId, d.userId), e(x.kind, "timer.idle_warning")),
    });
    expect(n?.title).toBe("Are you still working?");
    expect(n?.body).toContain("stops in about 4 min");

    await quietFor(31 * MIN);
    expect(await warnIdleSessions(now, scope)).toBe(0);
    expect(await stopIdleSessions(now, scope)).toBe(1);
  });
});

describe("time export", () => {
  it("exports sessions, page and person totals with a date range", async () => {
    const csv = await exportProjectTime(pm, projectId, { view: "people", from: null, to: null });
    expect(csv).toContain("Project,Person,Email,Sessions,Clocked (min)");
    const future = new Date(Date.now() + 60 * MIN);
    const none = await listTimeSessions(pm, [projectId], { from: future });
    expect(none).toEqual([]);
    const all = await listTimeSessions(pm, [projectId]);
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((r) => r.project.length > 0)).toBe(true);
  });

  it("never reads another org's sessions or projects", async () => {
    const other = await makeOrg("team-time-other");
    const intruder = await makeUser(other, "org_admin");
    expect(await listTimeSessions(intruder, [projectId])).toEqual([]);
    await expect(canSeeTeamTime(intruder, projectId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listWorkingNow(intruder, projectId)).resolves.toEqual([]);
    expect((await teamTimeProjects(intruder)).map((p) => p.id)).not.toContain(projectId);
  });
});
