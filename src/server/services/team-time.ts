import "server-only";
import { and, asc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Ctx, can } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  defect,
  member,
  page,
  project,
  projectMember,
  user,
  workItem,
  workItemSession,
} from "@/server/db/schema";
import { type LiveState, liveState, segmentMs, verifiedSegmentMs } from "@/lib/time";
import type { TimeSessionRow } from "@/lib/time-report";
import { projectCtx } from "./access";
import { STAGE_WORK_LABEL } from "./timers";

/**
 * Team time: who is working on what right now, and every session for reports and exports.
 * Visible to org admins, PMs, business analysts and team leads (org-wide or on the project).
 * Everyone else sees only their own timer.
 */

async function isOrgLead(ctx: Ctx) {
  const m = await db.query.member.findFirst({
    columns: { isLead: true },
    where: and(eq(member.organizationId, ctx.organizationId), eq(member.userId, ctx.userId)),
  });
  return m?.isLead === true;
}

export async function canSeeTeamTime(ctx: Ctx, projectId: string): Promise<boolean> {
  const scoped = await projectCtx(ctx, projectId);
  if (can(scoped, "project:manage")) return true;
  if (ctx.role === "business_analyst" || scoped.role === "business_analyst") return true;
  if (await isOrgLead(ctx)) return true;
  const lead = await db.query.projectMember.findFirst({
    columns: { id: true },
    where: and(
      eq(projectMember.organizationId, ctx.organizationId),
      eq(projectMember.projectId, projectId),
      eq(projectMember.userId, ctx.userId),
      eq(projectMember.isLead, true),
    ),
  });
  return !!lead;
}

/** Projects whose team time the caller may see, for the all-projects export. */
export async function teamTimeProjects(ctx: Ctx) {
  const all = await db
    .select({ id: project.id, name: project.name })
    .from(project)
    .where(eq(project.organizationId, ctx.organizationId))
    .orderBy(asc(project.name));
  const out: typeof all = [];
  for (const p of all) {
    try {
      if (await canSeeTeamTime(ctx, p.id)) out.push(p);
    } catch {
      // Not a member of this project.
    }
  }
  return out;
}

export type WorkingNow = {
  sessionId: string;
  userId: string;
  name: string;
  pageId: string;
  pageKey: string;
  pageName: string;
  kind: "task" | "bug" | "stage";
  item: string;
  startedAt: Date;
  state: LiveState;
  /** Since when the state holds (idle / no signal), or the start for active. */
  stateSince: Date;
  clockedMs: number;
};

function itemLabel(r: {
  kind: "task" | "bug" | "stage";
  stage: string | null;
  taskTitle: string | null;
  bugKey: string | null;
  bugTitle: string | null;
}) {
  if (r.kind === "task") return r.taskTitle ?? "Task";
  if (r.kind === "bug") return r.bugKey ? `${r.bugKey} ${r.bugTitle ?? ""}`.trim() : "Bug";
  const label = r.stage ? (STAGE_WORK_LABEL as Record<string, string>)[r.stage] : undefined;
  return label ? `${label} work` : "Page work";
}

/** Every running timer in the project. Caller must pass canSeeTeamTime first. */
export async function listWorkingNow(ctx: Ctx, projectId: string, now = new Date()) {
  const rows = await db
    .select({
      sessionId: workItemSession.id,
      userId: workItemSession.userId,
      name: user.name,
      pageId: page.id,
      pageKey: page.key,
      pageName: page.name,
      kind: workItemSession.kind,
      stage: workItemSession.stage,
      taskTitle: workItem.title,
      bugKey: defect.key,
      bugTitle: defect.title,
      startedAt: workItemSession.startedAt,
      lastHeartbeatAt: workItemSession.lastHeartbeatAt,
      lastAliveAt: workItemSession.lastAliveAt,
      activitySource: workItemSession.activitySource,
    })
    .from(workItemSession)
    .innerJoin(page, eq(page.id, workItemSession.pageId))
    .innerJoin(user, eq(user.id, workItemSession.userId))
    .leftJoin(workItem, eq(workItem.id, workItemSession.workItemId))
    .leftJoin(defect, eq(defect.id, workItemSession.defectId))
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(page.organizationId, ctx.organizationId),
        eq(page.projectId, projectId),
        isNull(workItemSession.endedAt),
      ),
    )
    .orderBy(asc(user.name));
  return rows.map((r): WorkingNow => {
    const live = liveState(r, now);
    return {
      sessionId: r.sessionId,
      userId: r.userId,
      name: r.name,
      pageId: r.pageId,
      pageKey: r.pageKey,
      pageName: r.pageName,
      kind: r.kind,
      item: itemLabel(r),
      startedAt: r.startedAt,
      state: live.state,
      stateSince: live.since,
      clockedMs: now.getTime() - r.startedAt.getTime(),
    };
  });
}

export type TimeRange = { from?: Date | null; to?: Date | null };

/**
 * Every session in the given projects that started in the range, for reports and CSV export.
 * Projects must already be checked with canSeeTeamTime.
 */
export async function listTimeSessions(
  ctx: Ctx,
  projectIds: string[],
  range: TimeRange = {},
  now = new Date(),
): Promise<TimeSessionRow[]> {
  if (projectIds.length === 0) return [];
  const adjuster = alias(user, "adjuster");
  const rows = await db
    .select({
      projectName: project.name,
      pageKey: page.key,
      pageName: page.name,
      pageStage: page.stage,
      kind: workItemSession.kind,
      stage: workItemSession.stage,
      taskTitle: workItem.title,
      bugKey: defect.key,
      bugTitle: defect.title,
      person: user.name,
      personEmail: user.email,
      startedAt: workItemSession.startedAt,
      endedAt: workItemSession.endedAt,
      endReason: workItemSession.endReason,
      heartbeatCount: workItemSession.heartbeatCount,
      verifiedMs: workItemSession.verifiedMs,
      activitySource: workItemSession.activitySource,
      manual: workItemSession.manual,
      adjustedAt: workItemSession.adjustedAt,
      adjustReason: workItemSession.adjustReason,
      adjustedBy: adjuster.name,
    })
    .from(workItemSession)
    .innerJoin(page, eq(page.id, workItemSession.pageId))
    .innerJoin(project, eq(project.id, page.projectId))
    .innerJoin(user, eq(user.id, workItemSession.userId))
    .leftJoin(workItem, eq(workItem.id, workItemSession.workItemId))
    .leftJoin(defect, eq(defect.id, workItemSession.defectId))
    .leftJoin(adjuster, eq(adjuster.id, workItemSession.adjustedById))
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(page.organizationId, ctx.organizationId),
        inArray(page.projectId, projectIds),
        range.from ? gte(workItemSession.startedAt, range.from) : undefined,
        range.to ? lt(workItemSession.startedAt, range.to) : undefined,
      ),
    )
    .orderBy(asc(project.name), asc(page.key), asc(workItemSession.startedAt));

  return rows.map((r) => {
    const seg = {
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      heartbeatCount: r.heartbeatCount,
      verifiedMs: r.verifiedMs,
    };
    const clockedMs = segmentMs(seg, now);
    // Null = no activity data (includes time added by hand, which is never verified).
    const verifiedMs = verifiedSegmentMs(seg, now);
    return {
      project: r.projectName,
      pageKey: r.pageKey,
      pageName: r.pageName,
      pageStage: r.pageStage,
      kind: r.kind,
      item: itemLabel(r),
      person: r.person,
      personEmail: r.personEmail,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      endReason: r.endReason,
      clockedMs,
      verifiedMs,
      activityChecked: r.activitySource,
      manual: r.manual,
      adjusted: r.adjustedAt !== null,
      adjustReason: r.adjustReason,
      adjustedBy: r.adjustedBy,
    };
  });
}
