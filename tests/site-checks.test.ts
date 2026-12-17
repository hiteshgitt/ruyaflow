import http from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, checkRun, projectMember } from "@/server/db/schema";
import { isPublicAddress } from "@/server/checks/fetch-page";
import { ValidationError } from "@/server/services/errors";
import { setPageLink } from "@/server/services/links";
import {
  STALE_RUN_MS,
  evaluateUrl,
  executeCheckRun,
  listCheckRuns,
  requestCheckRun,
} from "@/server/services/site-checks";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

const PAGE = `<!doctype html><html lang="en"><head><title>Services for growing teams</title>
<meta name="viewport" content="width=device-width"></head>
<body><h1>Services</h1><img src="/hero.png"><a href="/ok">ok</a><a href="/gone">gone</a>
<p>Lorem ipsum</p></body></html>`;

let server: http.Server;
let base: string;
let orgId: string;
let pm: Ctx;
let designer: Ctx;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/" || req.url === "/ok") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(req.method === "HEAD" ? undefined : PAGE);
    }
    if (req.url === "/private") {
      res.writeHead(401);
      return res.end();
    }
    if (req.url === "/to-ok") {
      res.writeHead(302, { location: "/" });
      return res.end();
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  orgId = await makeOrg("site-checks");
  pm = await makeUser(orgId, "project_manager");
  designer = await makeUser(orgId, "designer");
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
afterEach(() => {
  delete process.env.RUYAFLOW_CHECKS_ALLOW_PRIVATE;
});

const allowLocal = () => {
  process.env.RUYAFLOW_CHECKS_ALLOW_PRIVATE = "1";
};

async function pageWithBuild(url: string) {
  const p = await makeProject(orgId);
  const pg = await makePage(orgId, p.id, { stage: "qa" });
  await setPageLink(pm, pg.id, "build", url);
  return pg;
}

describe("automated checks on staging builds", () => {
  it("a new staging link queues a run as automation, bound to that build", async () => {
    const pg = await pageWithBuild(`${base}/`);
    const runs = await db.query.checkRun.findMany({ where: eq(checkRun.pageId, pg.id) });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      status: "queued",
      trigger: "new_build",
      requestedById: null,
      url: `${base}/`,
    });
    expect(runs[0]?.artifactVersionId).toBeTruthy();
  });

  it("runs the checks against the page and stores evidence with an automation audit", async () => {
    allowLocal();
    const pg = await pageWithBuild(`${base}/`);
    const run = await db.query.checkRun.findFirst({ where: eq(checkRun.pageId, pg.id) });
    if (!run) throw new Error("no run");
    expect(await executeCheckRun(orgId, run.id)).toBe(true);

    const view = await listCheckRuns(pm, pg.id);
    expect(view.latest?.status).toBe("completed");
    expect(view.latest?.stale).toBe(false);
    const r = Object.fromEntries((view.latestCompleted?.results ?? []).map((x) => [x.code, x]));
    expect(r.reachable?.status).toBe("passed");
    expect(r.broken_links).toMatchObject({
      status: "failed",
      summary: "1 of 2 internal links broken",
    });
    expect(r.broken_links?.details[0]).toMatch(/\/gone — HTTP 404$/);
    expect(r.img_alt?.status).toBe("failed");
    expect(r.placeholders?.status).toBe("failed");
    expect(r.https?.status).toBe("failed");

    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, run.id), eq(auditEvent.action, "check_run.completed")),
    });
    expect(audit?.actorType).toBe("automation");
    // A second delivery of the same job is a no-op.
    expect(await executeCheckRun(orgId, run.id)).toBe(true);
    expect((await listCheckRuns(pm, pg.id)).latestCompleted?.results).toHaveLength(
      view.latestCompleted?.results.length ?? -1,
    );
  });

  it("follows redirects and reports login-protected staging as unavailable, not failed", async () => {
    allowLocal();
    const redirected = await evaluateUrl(`${base}/to-ok`);
    expect(redirected.find((o) => o.code === "reachable")?.status).toBe("passed");
    const locked = await evaluateUrl(`${base}/private`);
    expect(locked.every((o) => o.status === "unavailable")).toBe(true);
  });

  it("refuses private and internal addresses unless explicitly allowed", async () => {
    const out = await evaluateUrl(`${base}/`);
    expect(out.every((o) => o.status === "unavailable")).toBe(true);
    expect(out[0]?.summary).toMatch(/private or internal address/);
    const metadata = await evaluateUrl("http://169.254.169.254/latest/meta-data/");
    expect(metadata[0]?.summary).toMatch(/private or internal address/);
    for (const ip of [
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "::1",
      "::ffff:127.0.0.1",
      "fd00::1",
    ])
      expect(isPublicAddress(ip), ip).toBe(false);
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])
      expect(isPublicAddress(ip), ip).toBe(true);
  });

  it("manual runs need the staging link and the right role, and don't pile up", async () => {
    const p = await makeProject(orgId);
    const bare = await makePage(orgId, p.id);
    await expect(requestCheckRun(pm, bare.id)).rejects.toBeInstanceOf(ValidationError);

    const pg = await pageWithBuild(`${base}/`);
    await db.insert(projectMember).values({
      organizationId: orgId,
      projectId: pg.projectId,
      userId: designer.userId,
      role: "designer",
    });
    await expect(requestCheckRun(designer, pg.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await listCheckRuns(designer, pg.id)).canRun).toBe(false);

    // The automatic run is still queued: a click reuses it instead of starting another.
    const first = await requestCheckRun(pm, pg.id);
    expect(first.reused).toBe(true);
    // Once it is old enough to count as interrupted, a new run starts.
    await db
      .update(checkRun)
      .set({ createdAt: new Date(Date.now() - STALE_RUN_MS - 1000) })
      .where(eq(checkRun.pageId, pg.id));
    expect((await listCheckRuns(pm, pg.id)).latest?.status).toBe("interrupted");
    const second = await requestCheckRun(pm, pg.id);
    expect(second.reused).toBe(false);
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, second.id), eq(auditEvent.action, "check_run.request")),
    });
    expect(audit?.actorId).toBe(pm.userId);
  });

  it("results go out of date when the staging link changes", async () => {
    const pg = await pageWithBuild(`${base}/`);
    const run = await db.query.checkRun.findFirst({ where: eq(checkRun.pageId, pg.id) });
    if (!run) throw new Error("no run");
    await executeCheckRun(orgId, run.id, async () => [
      { code: "reachable", status: "passed", summary: "ok", details: [] },
    ]);
    await setPageLink(pm, pg.id, "build", `${base}/ok`);
    const view = await listCheckRuns(pm, pg.id);
    expect(view.latestCompleted?.stale).toBe(true);
    expect(view.latest?.status).toBe("queued");
    expect(view.latest?.stale).toBe(false);
  });

  it("an unexpected crash marks the run as failed, and unknown runs are retried", async () => {
    const pg = await pageWithBuild(`${base}/`);
    const run = await db.query.checkRun.findFirst({ where: eq(checkRun.pageId, pg.id) });
    if (!run) throw new Error("no run");
    await executeCheckRun(orgId, run.id, async () => {
      throw new Error("boom");
    });
    expect((await listCheckRuns(pm, pg.id)).latest).toMatchObject({
      status: "error",
      error: "boom",
    });
    expect(await executeCheckRun(orgId, "not-committed-yet")).toBe(false);
  });
});
