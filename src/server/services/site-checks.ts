import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  CHECK_DEFS,
  type CheckCode,
  type CheckOutcome,
  type LinkProbe,
  allUnavailable,
  analyzePage,
  extractInternalLinks,
} from "@/lib/site-checks";
import { type Ctx, ForbiddenError, can, isInternal } from "@/server/auth/permissions";
import { type Tx, db } from "@/server/db";
import { artifact, artifactVersion, checkResult, checkRun, page } from "@/server/db/schema";
import type { CheckRunStatus } from "@/server/db/schema/enums";
import { describeFetchError, fetchPage } from "@/server/checks/fetch-page";
import { queueCheckRun } from "@/server/jobs/boss";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";

/** A queued/running run older than this is treated as interrupted (worker restart, crash). */
export const STALE_RUN_MS = 10 * 60 * 1000;
export const MAX_LINKS = 25;
const LINK_CONCURRENCY = 4;

const canRunChecks = (scoped: Ctx) =>
  can(scoped, "checklist:qa") || can(scoped, "artifact:build") || can(scoped, "project:manage");

const isActive = (r: { status: CheckRunStatus; createdAt: Date }, now = Date.now()) =>
  (r.status === "queued" || r.status === "running") && now - r.createdAt.getTime() < STALE_RUN_MS;

async function currentBuild(tx: Tx | typeof db, organizationId: string, pageId: string) {
  const [row] = await tx
    .select({ versionId: artifactVersion.id, url: artifactVersion.url })
    .from(artifact)
    .innerJoin(artifactVersion, eq(artifactVersion.id, artifact.currentVersionId))
    .where(
      and(
        eq(artifact.organizationId, organizationId),
        eq(artifact.pageId, pageId),
        eq(artifact.kind, "build"),
      ),
    );
  return row?.url ? { versionId: row.versionId, url: row.url } : null;
}

/**
 * Called inside setPageLink's transaction when the staging link changes: queue a run for the
 * new build. Recorded as automation. The job is sent with a delay and retries until committed.
 */
export async function queueRunForNewBuild(
  tx: Tx,
  ctx: Ctx,
  p: { pageId: string; projectId: string; artifactVersionId: string; url: string },
) {
  const [run] = await tx
    .insert(checkRun)
    .values({
      organizationId: ctx.organizationId,
      projectId: p.projectId,
      pageId: p.pageId,
      artifactVersionId: p.artifactVersionId,
      url: p.url,
      trigger: "new_build",
    })
    .returning({ id: checkRun.id });
  if (!run) throw new Error("Check run insert failed");
  await queueCheckRun({ organizationId: ctx.organizationId, runId: run.id });
  return run.id;
}

/** "Run checks" on the current staging build. Reuses a run already in progress. */
export async function requestCheckRun(ctx: Ctx, pageId: string) {
  const p = await db.query.page.findFirst({
    columns: { id: true, projectId: true },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, p.projectId);
  if (!canRunChecks(scoped)) throw new ForbiddenError("checklist:qa");

  const runId = await db.transaction(async (tx) => {
    const build = await currentBuild(tx, ctx.organizationId, pageId);
    if (!build) throw new ValidationError("Add the staging link before running checks");
    // Serialize per page so two clicks can't start two runs.
    await tx.select({ id: page.id }).from(page).where(eq(page.id, pageId)).for("update");
    const [latest] = await tx
      .select({ id: checkRun.id, status: checkRun.status, createdAt: checkRun.createdAt })
      .from(checkRun)
      .where(and(eq(checkRun.organizationId, ctx.organizationId), eq(checkRun.pageId, pageId)))
      .orderBy(desc(checkRun.createdAt))
      .limit(1);
    if (latest && isActive(latest)) return { id: latest.id, reused: true };
    const [run] = await tx
      .insert(checkRun)
      .values({
        organizationId: ctx.organizationId,
        projectId: p.projectId,
        pageId,
        artifactVersionId: build.versionId,
        url: build.url,
        trigger: "manual",
        requestedById: ctx.userId,
      })
      .returning({ id: checkRun.id });
    if (!run) throw new Error("Check run insert failed");
    await recordAudit(tx, scoped, {
      entity: "check_run",
      entityId: run.id,
      action: "check_run.request",
      projectId: p.projectId,
      pageId,
      after: { url: build.url },
    });
    return { id: run.id, reused: false };
  });
  if (!runId.reused) await queueCheckRun({ organizationId: ctx.organizationId, runId: runId.id });
  return runId;
}

async function probeLinks(urls: string[]): Promise<LinkProbe> {
  const toCheck = urls.slice(0, MAX_LINKS);
  const broken: LinkProbe["broken"] = [];
  let next = 0;
  async function worker() {
    while (next < toCheck.length) {
      const url = toCheck[next++];
      if (!url) return;
      try {
        let r = await fetchPage(url, { method: "HEAD", timeoutMs: 8_000 });
        // Some servers refuse HEAD; ask again with a small GET before calling it broken.
        if (r.status === 405 || r.status === 501 || r.status === 403)
          r = await fetchPage(url, { method: "GET", timeoutMs: 8_000, maxBytes: 64 * 1024 });
        if (r.status >= 400) broken.push({ url, problem: `HTTP ${r.status}` });
      } catch (e) {
        broken.push({ url, problem: describeFetchError(e) });
      }
    }
  }
  await Promise.all(Array.from({ length: LINK_CONCURRENCY }, worker));
  return { checked: toCheck.length, skipped: urls.length - toCheck.length, broken };
}

/** Fetch the page and evaluate it. Never throws for a site problem: those become results. */
export async function evaluateUrl(url: string): Promise<CheckOutcome[]> {
  let res;
  try {
    res = await fetchPage(url);
  } catch (e) {
    return allUnavailable(`Couldn't reach the page: ${describeFetchError(e)}`);
  }
  const contentType = res.headers["content-type"] ?? "";
  if (res.status >= 200 && res.status < 300 && !/html/i.test(contentType))
    return allUnavailable(`Not an HTML page (${contentType || "no content type"})`, [
      { code: "reachable", status: "passed", summary: `Loaded (HTTP ${res.status})`, details: [] },
    ]);
  const okPage = res.status >= 200 && res.status < 300;
  const links = okPage ? await probeLinks(extractInternalLinks(res.body, res.finalUrl)) : null;
  return analyzePage(
    {
      finalUrl: res.finalUrl,
      status: res.status,
      headers: res.headers,
      html: res.body,
      elapsedMs: res.elapsedMs,
      bytes: res.bytes,
      truncated: res.truncated,
    },
    links,
  );
}

/**
 * Worker entry point. Claims a queued run, evaluates its URL and stores the results.
 * Returns false when the run isn't visible yet (sender's transaction not committed: retry).
 */
export async function executeCheckRun(
  organizationId: string,
  runId: string,
  evaluate: (url: string) => Promise<CheckOutcome[]> = evaluateUrl,
): Promise<boolean> {
  const [claimed] = await db
    .update(checkRun)
    .set({ status: "running", startedAt: new Date() })
    .where(
      and(
        eq(checkRun.id, runId),
        eq(checkRun.organizationId, organizationId),
        eq(checkRun.status, "queued"),
      ),
    )
    .returning();
  if (!claimed) {
    const exists = await db.query.checkRun.findFirst({
      columns: { id: true },
      where: and(eq(checkRun.id, runId), eq(checkRun.organizationId, organizationId)),
    });
    return !!exists; // already claimed/finished → done; missing → not committed yet
  }

  let outcomes: CheckOutcome[];
  try {
    outcomes = await evaluate(claimed.url);
  } catch (e) {
    await db
      .update(checkRun)
      .set({
        status: "error",
        error: e instanceof Error ? e.message.slice(0, 300) : "Check run failed",
        finishedAt: new Date(),
      })
      .where(eq(checkRun.id, runId));
    return true;
  }

  await db.transaction(async (tx) => {
    if (outcomes.length > 0)
      await tx.insert(checkResult).values(
        outcomes.map((o) => ({
          organizationId,
          runId,
          code: o.code,
          status: o.status,
          summary: o.summary.slice(0, 500),
          details: o.details.map((d) => d.slice(0, 500)),
        })),
      );
    await tx
      .update(checkRun)
      .set({ status: "completed", finishedAt: new Date() })
      .where(eq(checkRun.id, runId));
    const count = (s: string) => outcomes.filter((o) => o.status === s).length;
    await recordAudit(
      tx,
      { organizationId, userId: null },
      {
        entity: "check_run",
        entityId: runId,
        action: "check_run.completed",
        projectId: claimed.projectId,
        pageId: claimed.pageId,
        actorType: "automation",
        after: {
          url: claimed.url,
          passed: count("passed"),
          failed: count("failed"),
          unavailable: count("unavailable"),
        },
      },
    );
  });
  return true;
}

export type CheckRunView = {
  id: string;
  status: CheckRunStatus | "interrupted";
  trigger: "new_build" | "manual";
  url: string;
  createdAt: Date;
  finishedAt: Date | null;
  error: string | null;
  /** Ran on a build that is no longer the page's current staging link. */
  stale: boolean;
  results: {
    code: CheckCode;
    label: string;
    group: (typeof CHECK_DEFS)[CheckCode]["group"];
    status: "passed" | "failed" | "unavailable";
    summary: string;
    details: string[];
  }[];
};

/** Latest runs for a page (internal team only), newest first, with results for the newest. */
export async function listCheckRuns(ctx: Ctx, pageId: string) {
  const p = await db.query.page.findFirst({
    columns: { id: true, projectId: true },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, p.projectId);
  if (!isInternal(scoped)) throw new NotFoundError("Page");

  const [build, runs] = await Promise.all([
    currentBuild(db, ctx.organizationId, pageId),
    db
      .select()
      .from(checkRun)
      .where(and(eq(checkRun.organizationId, ctx.organizationId), eq(checkRun.pageId, pageId)))
      .orderBy(desc(checkRun.createdAt))
      .limit(5),
  ]);
  const latestCompleted = runs.find((r) => r.status === "completed");
  const results = latestCompleted
    ? await db
        .select()
        .from(checkResult)
        .where(
          and(
            eq(checkResult.organizationId, ctx.organizationId),
            inArray(checkResult.runId, [latestCompleted.id]),
          ),
        )
    : [];

  const now = Date.now();
  const view = (r: (typeof runs)[number]): CheckRunView => ({
    id: r.id,
    status:
      (r.status === "queued" || r.status === "running") && !isActive(r, now)
        ? "interrupted"
        : r.status,
    trigger: r.trigger,
    url: r.url,
    createdAt: r.createdAt,
    finishedAt: r.finishedAt,
    error: r.error,
    stale: !build || r.artifactVersionId !== build.versionId,
    results:
      r.id === latestCompleted?.id
        ? results
            .filter((x): x is typeof x & { code: CheckCode } => x.code in CHECK_DEFS)
            .map((x) => ({
              code: x.code,
              label: CHECK_DEFS[x.code].label,
              group: CHECK_DEFS[x.code].group,
              status: x.status === "passed" || x.status === "failed" ? x.status : "unavailable",
              summary: x.summary,
              details: x.details,
            }))
        : [],
  });

  return {
    hasBuild: !!build,
    canRun: canRunChecks(scoped),
    latest: runs[0] ? view(runs[0]) : null,
    latestCompleted: latestCompleted ? view(latestCompleted) : null,
  };
}
export type PageChecks = Awaited<ReturnType<typeof listCheckRuns>>;
