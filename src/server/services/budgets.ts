import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import {
  type Budget,
  type TimeEntry,
  alertPeriod,
  alertToSend,
  budgetSummary,
  formatHours,
} from "@/lib/budget";
import { segmentMs } from "@/lib/time";
import { type Ctx, ForbiddenError, assertCan, can } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  changeRequest,
  importedTime,
  page,
  project,
  projectBudget,
  projectMember,
  user,
  workItemSession,
} from "@/server/db/schema";
import type { BudgetKind } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { ValidationError } from "./errors";
import { notify } from "./notifications";
import { canSeeTeamTime } from "./team-time";

const MAX_HOURS = 100_000;

/**
 * The project's budget and what has been used against it, from recorded time only.
 * Same audience as team time: PMs, BAs and team leads.
 */
export async function getProjectBudget(ctx: Ctx, projectId: string, now = new Date()) {
  if (!(await canSeeTeamTime(ctx, projectId)))
    throw new ForbiddenError("project:manage", "Only PMs, BAs and team leads can see budgets");
  const scoped = await projectCtx(ctx, projectId);
  const { row, summary, extras } = await loadBudget(ctx.organizationId, projectId, now);
  return {
    summary,
    note: row?.note ?? null,
    updatedAt: row?.updatedAt ?? null,
    extras,
    canEdit: can(scoped, "project:manage"),
  };
}
export type ProjectBudgetView = Awaited<ReturnType<typeof getProjectBudget>>;

/** Budget row, usage summary and billable extras. Callers check access first. */
async function loadBudget(org: string, projectId: string, now: Date) {
  const [row, sessions, imported, changes] = await Promise.all([
    db
      .select()
      .from(projectBudget)
      .where(and(eq(projectBudget.organizationId, org), eq(projectBudget.projectId, projectId)))
      .then((rows) => rows[0]),
    db
      .select({
        startedAt: workItemSession.startedAt,
        endedAt: workItemSession.endedAt,
        verifiedMs: workItemSession.verifiedMs,
        manual: workItemSession.manual,
        userId: workItemSession.userId,
        userName: user.name,
        pageId: page.id,
        pageKey: page.key,
        pageName: page.name,
      })
      .from(workItemSession)
      .innerJoin(page, eq(page.id, workItemSession.pageId))
      .innerJoin(user, eq(user.id, workItemSession.userId))
      .where(and(eq(workItemSession.organizationId, org), eq(page.projectId, projectId))),
    db
      .select({
        minutes: importedTime.minutes,
        startedOn: importedTime.startedOn,
        finishedOn: importedTime.finishedOn,
        createdAt: importedTime.createdAt,
        userId: importedTime.userId,
        userName: user.name,
        personName: importedTime.personName,
        pageId: page.id,
        pageKey: page.key,
        pageName: page.name,
      })
      .from(importedTime)
      .leftJoin(user, eq(user.id, importedTime.userId))
      .leftJoin(page, eq(page.id, importedTime.pageId))
      .where(and(eq(importedTime.organizationId, org), eq(importedTime.projectId, projectId))),
    db
      .select({ estimateMinutes: changeRequest.estimateMinutes })
      .from(changeRequest)
      .where(
        and(
          eq(changeRequest.organizationId, org),
          eq(changeRequest.projectId, projectId),
          eq(changeRequest.billable, true),
          inArray(changeRequest.status, ["authorized", "done"]),
        ),
      ),
  ]);

  const entries: TimeEntry[] = [
    ...sessions.map((s) => ({
      at: s.startedAt,
      ms: segmentMs(s, now),
      verifiedMs: s.manual ? 0 : s.verifiedMs,
      source: s.manual ? ("manual" as const) : ("timer" as const),
      personId: s.userId,
      personName: s.userName,
      pageId: s.pageId,
      pageLabel: `${s.pageKey} ${s.pageName}`,
    })),
    ...imported.map((i) => ({
      at: new Date(
        `${i.startedOn ?? i.finishedOn ?? i.createdAt.toISOString().slice(0, 10)}T12:00:00Z`,
      ),
      ms: i.minutes * 60_000,
      verifiedMs: 0,
      source: "imported" as const,
      personId: i.userId,
      personName: i.userName ?? i.personName ?? "Unnamed in the record",
      pageId: i.pageId,
      pageLabel: i.pageKey ? `${i.pageKey} ${i.pageName}` : "",
    })),
  ];
  const budget: Budget | null = row
    ? { kind: row.kind, minutes: row.minutes, alertPercent: row.alertPercent }
    : null;

  return {
    row,
    summary: budgetSummary(budget, entries, now),
    extras: {
      count: changes.length,
      estimatedMinutes: changes.reduce((n, c) => n + (c.estimateMinutes ?? 0), 0),
      unestimated: changes.filter((c) => c.estimateMinutes === null).length,
    },
  };
}

/** Set or clear (null) the project's budget. PM / org admin only; audited. */
export async function setProjectBudget(
  ctx: Ctx,
  projectId: string,
  input: { kind: BudgetKind; hours: number; alertPercent: number; note?: string | null } | null,
) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "project:manage");
  let values: {
    kind: BudgetKind;
    minutes: number;
    alertPercent: number;
    note: string | null;
  } | null = null;
  if (input) {
    if (!Number.isFinite(input.hours) || input.hours <= 0 || input.hours > MAX_HOURS)
      throw new ValidationError("Enter the budget in hours, more than 0");
    if (!Number.isInteger(input.alertPercent) || input.alertPercent < 1 || input.alertPercent > 100)
      throw new ValidationError("The alert level is a percentage from 1 to 100");
    const note = input.note?.trim() || null;
    if (note && note.length > 500) throw new ValidationError("Keep the note under 500 characters");
    values = {
      kind: input.kind,
      minutes: Math.round(input.hours * 60),
      alertPercent: input.alertPercent,
      note,
    };
  }

  await db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(projectBudget)
      .where(
        and(
          eq(projectBudget.organizationId, ctx.organizationId),
          eq(projectBudget.projectId, projectId),
        ),
      )
      .for("update");
    const was = before
      ? {
          kind: before.kind,
          minutes: before.minutes,
          alertPercent: before.alertPercent,
          note: before.note,
        }
      : null;
    if (values === null) {
      if (!before) return;
      await tx.delete(projectBudget).where(eq(projectBudget.id, before.id));
    } else if (before) {
      await tx
        .update(projectBudget)
        // A changed budget re-arms its alerts.
        .set({
          ...values,
          alertedLevel: null,
          alertedPeriod: null,
          updatedById: ctx.userId,
          updatedAt: new Date(),
        })
        .where(eq(projectBudget.id, before.id));
    } else {
      await tx.insert(projectBudget).values({
        organizationId: ctx.organizationId,
        projectId,
        ...values,
        updatedById: ctx.userId,
      });
    }
    await recordAudit(tx, scoped, {
      entity: "project",
      entityId: projectId,
      action: "project.budget",
      projectId,
      before: was,
      after: values,
    });
  });
}

/**
 * Hourly sweep (all organisations): notify the project's PMs, and whoever set the budget, when
 * usage reaches the alert level or goes over. Each level is sent once per period; a retainer
 * re-arms every month. Audited as automation.
 */
export async function sendBudgetAlerts(now = new Date()) {
  const budgets = await db
    .select({
      id: projectBudget.id,
      organizationId: projectBudget.organizationId,
      projectId: projectBudget.projectId,
    })
    .from(projectBudget)
    .innerJoin(project, eq(project.id, projectBudget.projectId))
    .where(eq(project.status, "active"));
  let sent = 0;
  for (const b of budgets) {
    const { row, summary } = await loadBudget(b.organizationId, b.projectId, now);
    if (!row || summary.budgetMs === null) continue;
    const period = alertPeriod(row.kind, now);
    const level = alertToSend(summary.state, period, {
      level: row.alertedLevel,
      period: row.alertedPeriod,
    });
    if (!level) continue;
    const delivered = await db.transaction(async (tx) => {
      // Re-check under a lock so two workers never send the same alert.
      const [locked] = await tx
        .select()
        .from(projectBudget)
        .where(eq(projectBudget.id, row.id))
        .for("update");
      if (
        !locked ||
        alertToSend(summary.state, period, {
          level: locked.alertedLevel,
          period: locked.alertedPeriod,
        }) !== level
      )
        return false;
      await tx
        .update(projectBudget)
        .set({ alertedLevel: level, alertedPeriod: period })
        .where(eq(projectBudget.id, row.id));
      const [pms, proj] = await Promise.all([
        tx
          .select({ userId: projectMember.userId })
          .from(projectMember)
          .where(
            and(
              eq(projectMember.organizationId, b.organizationId),
              eq(projectMember.projectId, b.projectId),
              eq(projectMember.role, "project_manager"),
            ),
          ),
        tx
          .select({ name: project.name, ownerId: project.ownerId })
          .from(project)
          .where(eq(project.id, b.projectId))
          .then((r) => r[0]),
      ]);
      const pct = Math.round((summary.usedRatio ?? 0) * 100);
      const used = `${formatHours(summary.used.ms)} of ${formatHours(summary.budgetMs ?? 0)} used (${pct}%)`;
      const when = row.kind === "retainer" ? ` in ${summary.period.label}` : "";
      await notify(
        tx,
        { organizationId: b.organizationId, userId: "" },
        [...pms.map((p) => p.userId), row.updatedById, proj?.ownerId],
        {
          kind: "budget.alert",
          title:
            level === "over"
              ? `Over budget: ${proj?.name ?? "project"}`
              : `Budget nearly used: ${proj?.name ?? "project"}`,
          body: `${used}${when}.`,
          href: `/projects/${b.projectId}/budget`,
        },
      );
      await recordAudit(
        tx,
        { organizationId: b.organizationId, userId: null },
        {
          entity: "project",
          entityId: b.projectId,
          action: "project.budget_alert",
          projectId: b.projectId,
          actorType: "automation",
          after: { level, period, usedMs: summary.used.ms, budgetMs: summary.budgetMs },
        },
      );
      return true;
    });
    if (delivered) sent += 1;
  }
  return sent;
}
