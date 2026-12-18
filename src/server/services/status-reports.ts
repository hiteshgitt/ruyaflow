import "server-only";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  type ReportInput,
  type StatusReport,
  buildStatusReport,
  isWeekStart,
} from "@/lib/status-report";
import { type Ctx, assertCan, can, isInternal } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  auditEvent,
  blocker,
  changeRequest,
  checkResult,
  checkRun,
  clientReview,
  defect,
  page,
  project,
  projectMember,
  statusReport,
  user,
} from "@/server/db/schema";
import { STAGES, type Stage } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { notify } from "./notifications";

const MAX_NOTE = 2000;
const asStage = (v: unknown): Stage | null =>
  typeof v === "string" && (STAGES as readonly string[]).includes(v) ? (v as Stage) : null;
const field = (json: unknown, key: string): unknown =>
  json && typeof json === "object" && key in json ? (json as Record<string, unknown>)[key] : null;

async function gather(org: string, projectId: string, weekStart: string): Promise<ReportInput> {
  const [pages, moves, reviews, bugs, closes, changes, blockers, runs] = await Promise.all([
    db
      .select({
        id: page.id,
        key: page.key,
        name: page.name,
        stage: page.stage,
        dueDate: page.dueDate,
      })
      .from(page)
      .where(and(eq(page.organizationId, org), eq(page.projectId, projectId))),
    db
      .select({
        pageId: auditEvent.pageId,
        action: auditEvent.action,
        after: auditEvent.after,
        at: auditEvent.createdAt,
      })
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.organizationId, org),
          eq(auditEvent.projectId, projectId),
          inArray(auditEvent.action, ["stage.advance", "stage.rework"]),
        ),
      ),
    db
      .select({
        pageId: clientReview.pageId,
        status: clientReview.status,
        sharedAt: clientReview.createdAt,
        decidedAt: clientReview.decidedAt,
      })
      .from(clientReview)
      .where(and(eq(clientReview.organizationId, org), eq(clientReview.projectId, projectId))),
    db
      .select({
        id: defect.id,
        severity: defect.severity,
        status: defect.status,
        createdAt: defect.createdAt,
      })
      .from(defect)
      .innerJoin(page, eq(page.id, defect.pageId))
      .where(and(eq(defect.organizationId, org), eq(page.projectId, projectId))),
    db
      .select({ entityId: auditEvent.entityId, after: auditEvent.after, at: auditEvent.createdAt })
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.organizationId, org),
          eq(auditEvent.projectId, projectId),
          eq(auditEvent.action, "defect.status"),
        ),
      ),
    db
      .select({
        key: changeRequest.key,
        title: changeRequest.title,
        status: changeRequest.status,
        createdAt: changeRequest.createdAt,
        decidedAt: changeRequest.decidedAt,
        completedAt: changeRequest.completedAt,
        estimateMinutes: changeRequest.estimateMinutes,
        billable: changeRequest.billable,
      })
      .from(changeRequest)
      .where(and(eq(changeRequest.organizationId, org), eq(changeRequest.projectId, projectId))),
    db
      .select({ pageId: blocker.pageId })
      .from(blocker)
      .innerJoin(page, eq(page.id, blocker.pageId))
      .where(
        and(
          eq(blocker.organizationId, org),
          eq(page.projectId, projectId),
          eq(blocker.mandatory, true),
          isNull(blocker.resolvedAt),
        ),
      ),
    db
      .select({ id: checkRun.id, pageId: checkRun.pageId })
      .from(checkRun)
      .where(
        and(
          eq(checkRun.organizationId, org),
          eq(checkRun.projectId, projectId),
          eq(checkRun.status, "completed"),
        ),
      )
      .orderBy(desc(checkRun.createdAt)),
  ]);

  // Last time each bug was closed (a reopened bug that is open again has no close).
  const closedAt = new Map<string, Date>();
  for (const c of closes)
    if (field(c.after, "status") === "closed") {
      const prev = closedAt.get(c.entityId);
      if (!prev || c.at > prev) closedAt.set(c.entityId, c.at);
    }
  const latestRun = new Map<string, string>();
  for (const r of runs) if (r.pageId && !latestRun.has(r.pageId)) latestRun.set(r.pageId, r.id);
  const runIds = [...latestRun.values()];
  const results =
    runIds.length === 0
      ? []
      : await db
          .select({ runId: checkResult.runId, status: checkResult.status })
          .from(checkResult)
          .where(and(eq(checkResult.organizationId, org), inArray(checkResult.runId, runIds)));
  const perRun = new Map<string, { passed: number; total: number }>();
  for (const r of results) {
    const e = perRun.get(r.runId) ?? { passed: 0, total: 0 };
    e.total += 1;
    if (r.status === "passed") e.passed += 1;
    perRun.set(r.runId, e);
  }

  return {
    weekStart,
    pages,
    moves: moves.flatMap((m) => {
      const to = asStage(field(m.after, "stage"));
      return m.pageId && to
        ? [{ pageId: m.pageId, at: m.at, to, rework: m.action === "stage.rework" }]
        : [];
    }),
    reviews,
    bugs: bugs.map((b) => ({
      severity: b.severity,
      createdAt: b.createdAt,
      closedAt: b.status === "closed" ? (closedAt.get(b.id) ?? null) : null,
      open: b.status !== "closed" && b.status !== "wont_fix",
    })),
    changes,
    blockedPageIds: blockers.map((b) => b.pageId),
    checks: [...perRun.values()],
  };
}

function checkWeek(weekStart: string) {
  if (!isWeekStart(weekStart)) throw new ValidationError("Pick the Monday that starts the week");
}

/** The report as it would be published now. Internal team only. */
export async function previewStatusReport(
  ctx: Ctx,
  projectId: string,
  weekStart: string,
  now = new Date(),
): Promise<StatusReport> {
  const scoped = await projectCtx(ctx, projectId);
  if (!isInternal(scoped)) throw new NotFoundError("Project");
  checkWeek(weekStart);
  return buildStatusReport(await gather(ctx.organizationId, projectId, weekStart), now);
}

/**
 * Freeze the week's report with the PM's note, notify the client reviewers and audit it.
 * BA / PM only (`client:share`).
 */
export async function publishStatusReport(
  ctx: Ctx,
  projectId: string,
  weekStart: string,
  note: string | null,
  now = new Date(),
) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "client:share");
  checkWeek(weekStart);
  if (weekStart > now.toISOString().slice(0, 10))
    throw new ValidationError("That week hasn't started yet");
  const text = note?.trim() || null;
  if (text && text.length > MAX_NOTE)
    throw new ValidationError(`Keep the note under ${MAX_NOTE} characters`);
  const snapshot = buildStatusReport(await gather(ctx.organizationId, projectId, weekStart), now);

  const clients = await db
    .select({ userId: projectMember.userId })
    .from(projectMember)
    .where(
      and(
        eq(projectMember.organizationId, ctx.organizationId),
        eq(projectMember.projectId, projectId),
        eq(projectMember.role, "client_reviewer"),
      ),
    );
  const proj = await db.query.project.findFirst({
    columns: { name: true },
    where: and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)),
  });

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(statusReport)
      .values({
        organizationId: ctx.organizationId,
        projectId,
        weekStart,
        snapshot,
        note: text,
        publishedById: ctx.userId,
      })
      .returning({ id: statusReport.id });
    if (!row) throw new Error("insert failed");
    await recordAudit(tx, scoped, {
      entity: "status_report",
      entityId: row.id,
      action: "status_report.publish",
      projectId,
      after: { weekStart, note: text, recipients: clients.length },
    });
    await notify(
      tx,
      scoped,
      clients.map((c) => c.userId),
      {
        kind: "status_report.published",
        title: `Weekly update: ${proj?.name ?? "your project"}`,
        body: `Progress for the week of ${weekStart}`,
        href: `/review/reports/${row.id}`,
      },
    );
    return { id: row.id, recipients: clients.length };
  });
}

/** Published reports of a project, newest first. Everyone on the project, clients included. */
export async function listStatusReports(ctx: Ctx, projectId: string) {
  await projectCtx(ctx, projectId);
  return db
    .select({
      id: statusReport.id,
      weekStart: statusReport.weekStart,
      publishedAt: statusReport.publishedAt,
      publishedBy: user.name,
    })
    .from(statusReport)
    .leftJoin(user, eq(user.id, statusReport.publishedById))
    .where(
      and(
        eq(statusReport.organizationId, ctx.organizationId),
        eq(statusReport.projectId, projectId),
      ),
    )
    .orderBy(desc(statusReport.weekStart), desc(statusReport.publishedAt));
}

/** Reports published on every project the caller is a member of (the client's inbox). */
export async function listMyStatusReports(ctx: Ctx) {
  return db
    .select({
      id: statusReport.id,
      projectId: statusReport.projectId,
      projectName: project.name,
      weekStart: statusReport.weekStart,
      publishedAt: statusReport.publishedAt,
    })
    .from(statusReport)
    .innerJoin(project, eq(project.id, statusReport.projectId))
    .innerJoin(
      projectMember,
      and(
        eq(projectMember.projectId, statusReport.projectId),
        eq(projectMember.userId, ctx.userId),
        eq(projectMember.organizationId, ctx.organizationId),
      ),
    )
    .where(eq(statusReport.organizationId, ctx.organizationId))
    .orderBy(desc(statusReport.publishedAt))
    .limit(50);
}

/** One published report, for anyone on its project. */
export async function getStatusReport(ctx: Ctx, reportId: string) {
  const [row] = await db
    .select({
      r: statusReport,
      projectName: project.name,
      clientName: project.clientName,
      publishedBy: user.name,
    })
    .from(statusReport)
    .innerJoin(project, eq(project.id, statusReport.projectId))
    .leftJoin(user, eq(user.id, statusReport.publishedById))
    .where(and(eq(statusReport.id, reportId), eq(statusReport.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) throw new NotFoundError("Report");
  const scoped = await projectCtx(ctx, row.r.projectId);
  return {
    id: row.r.id,
    projectId: row.r.projectId,
    projectName: row.projectName,
    clientName: row.clientName,
    weekStart: row.r.weekStart,
    note: row.r.note,
    report: row.r.snapshot as StatusReport,
    publishedAt: row.r.publishedAt,
    publishedBy: row.publishedBy,
    internal: isInternal(scoped),
    canPublish: can(scoped, "client:share"),
  };
}
export type PublishedReport = Awaited<ReturnType<typeof getStatusReport>>;
