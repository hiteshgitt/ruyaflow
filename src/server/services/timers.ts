import "server-only";
import { and, asc, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { STAGE_LABEL, lowerLabel } from "@/lib/display";
import {
  ADJUST_WINDOW_MS,
  type HeartbeatSignal,
  MANUAL_MAX_MS,
  STAGE_SLOT,
  type TimedStage,
  activeMs,
  applyHeartbeat,
  estimateWarnDelayMs,
  formatActive,
  idleStopMs,
  lastSignOfLife,
  sessionEnd,
} from "@/lib/time";
import { type Ctx, ForbiddenError, can } from "@/server/auth/permissions";
import { type Tx, db } from "@/server/db";
import {
  type TimerTargetJson,
  defect,
  notification,
  page,
  projectMember,
  user,
  workItem,
  workItemSession,
} from "@/server/db/schema";
import type {
  ActivitySource,
  Role,
  SessionEndReason,
  SessionKind,
  Stage,
} from "@/server/db/schema/enums";
import { cancelEstimateWarningJob, scheduleEstimateWarning } from "@/server/jobs/boss";
import { projectCtx } from "./access";
import { extraHolders, myExtraPages, slotHolders } from "./page-team";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { notify } from "./notifications";
import { developerLeads, disciplineLeads, lockItem } from "./work-item-access";

/**
 * Work timers for everyone who carries a page: a developer's task, a bug fix or retest, or the
 * stage work itself (designing, building, testing, reviewing) for whoever holds that stage.
 *
 * One open session per person — starting anything pauses what was running. Sessions carry
 * proof-of-work heartbeats; with no sign of life for IDLE_STOP_MS a session ends at the last
 * sign. Missed time can be added afterwards, with a reason, and is never counted as verified.
 */

export type TimerTarget = TimerTargetJson;
type SessionRow = typeof workItemSession.$inferSelect;
type WorkItemRow = typeof workItem.$inferSelect;

const PAGE_SLOT_FIELD = {
  designer: "designerId",
  developer: "developerId",
  qa: "qaId",
  owner: "ownerId",
} as const;

/** The project role that does each stage's work ("owner" = whoever owns the page). */
const STAGE_ROLE: Record<TimedStage, Role | null> = {
  design: "designer",
  development: "developer",
  qa: "qa",
  internal_review: null,
};

/** Label of the work done in a stage, for timer titles. */
export const STAGE_WORK_LABEL: Record<TimedStage, string> = {
  design: "Design",
  development: "Development",
  qa: "QA testing",
  internal_review: "Internal review",
};

const BUG_ACTIVE = ["open", "in_progress", "reopened", "fixed", "retest"] as const;

type Resolved = {
  kind: SessionKind;
  pageId: string;
  projectId: string;
  pageKey: string;
  pageName: string;
  title: string;
  workItemId: string | null;
  defectId: string | null;
  stage: Stage | null;
  scoped: Ctx;
  task: WorkItemRow | null;
  /** Project role whose lead hears about corrections and missed time. */
  leadRole: Role | null;
};

function isTimedStage(s: Stage): s is TimedStage {
  return s in STAGE_SLOT;
}

/**
 * Who may time a target. `forManual` drops the "still open" checks so missed time can be
 * added to work that has since been finished.
 */
async function resolveTarget(
  tx: Tx,
  ctx: Ctx,
  target: TimerTarget,
  opts: { forManual?: boolean } = {},
): Promise<Resolved> {
  if (target.kind === "task") {
    const { w, projectId, scoped, pageKey, pageName } = await lockItem(tx, ctx, target.workItemId);
    if (!opts.forManual) {
      if (w.excluded) throw new ValidationError("This task is out of scope");
      if (w.done) throw new ValidationError("This task is already done");
      if (!w.estimateMinutes || !w.estimateSetAt)
        throw new ValidationError("Add an estimate before starting this task");
    }
    return {
      kind: "task",
      pageId: w.pageId,
      projectId,
      pageKey,
      pageName,
      title: w.title,
      workItemId: w.id,
      defectId: null,
      stage: null,
      scoped,
      task: w,
      leadRole: "developer",
    };
  }

  if (target.kind === "bug") {
    const [row] = await tx
      .select({
        d: defect,
        p: { id: page.id, projectId: page.projectId, key: page.key, name: page.name },
      })
      .from(defect)
      .innerJoin(page, and(eq(page.id, defect.pageId), eq(page.organizationId, ctx.organizationId)))
      .where(and(eq(defect.id, target.defectId), eq(defect.organizationId, ctx.organizationId)))
      .for("update", { of: defect });
    if (!row) throw new NotFoundError("Bug");
    const scoped = await projectCtx(ctx, row.p.projectId);
    // The developer it's assigned to fixes it; QA (triage) times retests.
    if (row.d.assigneeId !== ctx.userId && !can(scoped, "defect:triage"))
      throw new ForbiddenError("defect:triage", "Only the assignee or QA can time this bug");
    if (!opts.forManual && !(BUG_ACTIVE as readonly string[]).includes(row.d.status))
      throw new ValidationError("This bug is closed");
    return {
      kind: "bug",
      pageId: row.p.id,
      projectId: row.p.projectId,
      pageKey: row.p.key,
      pageName: row.p.name,
      title: `${row.d.key} ${row.d.title}`,
      workItemId: null,
      defectId: row.d.id,
      stage: null,
      scoped,
      task: null,
      leadRole: row.d.assigneeId === ctx.userId ? "developer" : "qa",
    };
  }

  const [p] = await tx
    .select()
    .from(page)
    .where(and(eq(page.id, target.pageId), eq(page.organizationId, ctx.organizationId)))
    .for("update");
  if (!p) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, p.projectId);
  if (!isTimedStage(p.stage)) throw new ValidationError("This page is done");
  const slot = STAGE_SLOT[p.stage];
  const holder = p[PAGE_SLOT_FIELD[slot]];
  const role = STAGE_ROLE[p.stage];
  const extra = slot === "owner" ? [] : await extraHolders(tx, ctx.organizationId, p.id, slot);
  if (holder !== ctx.userId && !extra.includes(ctx.userId)) {
    // Someone with the same discipline on the project may help (e.g. a second designer).
    const sameRole = role
      ? await tx.query.projectMember.findFirst({
          columns: { id: true },
          where: and(
            eq(projectMember.organizationId, ctx.organizationId),
            eq(projectMember.projectId, p.projectId),
            eq(projectMember.userId, ctx.userId),
            eq(projectMember.role, role),
          ),
        })
      : undefined;
    if (!sameRole)
      throw new ForbiddenError(
        "page:transition",
        `Only the page's ${slot === "owner" ? "owner" : slot} can time ${lowerLabel(STAGE_WORK_LABEL[p.stage])} here`,
      );
  }
  return {
    kind: "stage",
    pageId: p.id,
    projectId: p.projectId,
    pageKey: p.key,
    pageName: p.name,
    title: `${STAGE_WORK_LABEL[p.stage]} · ${p.name}`,
    workItemId: null,
    defectId: null,
    stage: p.stage,
    scoped,
    task: null,
    leadRole: role,
  };
}

function sameTarget(
  s: SessionRow,
  r: Pick<Resolved, "kind" | "workItemId" | "defectId" | "pageId" | "stage">,
) {
  if (s.kind !== r.kind) return false;
  if (r.kind === "task") return s.workItemId === r.workItemId;
  if (r.kind === "bug") return s.defectId === r.defectId;
  return s.pageId === r.pageId && s.stage === r.stage;
}

function auditEntity(r: {
  kind: SessionKind;
  workItemId: string | null;
  defectId: string | null;
  pageId: string;
}) {
  if (r.kind === "task" && r.workItemId)
    return { entity: "work_item", entityId: r.workItemId, prefix: "work_item" };
  if (r.kind === "bug" && r.defectId)
    return { entity: "defect", entityId: r.defectId, prefix: "timer" };
  return { entity: "page", entityId: r.pageId, prefix: "timer" };
}

async function leadsFor(tx: Tx, organizationId: string, projectId: string, role: Role | null) {
  if (!role) return [];
  if (role === "developer") return developerLeads(tx, organizationId, projectId);
  return disciplineLeads(tx, organizationId, projectId, role);
}

/* ---------- Start / pause ---------- */

/**
 * Start (or resume) a timer on any target. Pauses whatever else this person had running.
 * Tasks keep their estimate gate and the estimate-minus-10m warning.
 */
export async function startTimer(ctx: Ctx, target: TimerTarget) {
  return db.transaction(async (tx) => {
    const r = await resolveTarget(tx, ctx, target);
    const now = new Date();
    const mine = await tx
      .select()
      .from(workItemSession)
      .where(
        and(
          eq(workItemSession.organizationId, ctx.organizationId),
          eq(workItemSession.userId, ctx.userId),
          isNull(workItemSession.endedAt),
        ),
      );
    if (mine.some((s) => sameTarget(s, r))) throw new ValidationError("This is already running");
    if (r.kind === "task") {
      const other = await tx.query.workItemSession.findFirst({
        where: and(
          eq(workItemSession.organizationId, ctx.organizationId),
          eq(workItemSession.workItemId, r.workItemId ?? ""),
          isNull(workItemSession.endedAt),
        ),
      });
      if (other) throw new ValidationError("Someone else is already running this task");
    }

    // Context switch: whatever was running stops now.
    const switched: SessionRow[] = [];
    for (const s of mine) {
      switched.push(await endSession(tx, s, "switch", now));
      await clearWarningFor(tx, s);
    }

    const [session] = await tx
      .insert(workItemSession)
      .values({
        organizationId: ctx.organizationId,
        pageId: r.pageId,
        kind: r.kind,
        workItemId: r.workItemId,
        defectId: r.defectId,
        stage: r.stage,
        userId: ctx.userId,
        startedAt: now,
      })
      .returning();
    if (!session) throw new Error("Session insert failed");

    const a = auditEntity(r);
    let firstStart = false;
    if (r.task) {
      const w = r.task;
      firstStart = !w.startedAt;
      await tx
        .update(workItem)
        .set({
          startedAt: w.startedAt ?? now,
          startedById: w.startedById ?? ctx.userId,
          assigneeId: w.assigneeId ?? ctx.userId,
          updatedAt: now,
        })
        .where(eq(workItem.id, w.id));
    }
    await recordAudit(tx, r.scoped, {
      entity: a.entity,
      entityId: a.entityId,
      action:
        r.kind === "task" ? (firstStart ? "work_item.start" : "work_item.resume") : "timer.start",
      projectId: r.projectId,
      pageId: r.pageId,
      after: {
        title: r.title,
        kind: r.kind,
        stage: r.stage,
        sessionId: session.id,
        startedAt: now.toISOString(),
        switchedFrom: switched.map((s) => s.id),
      },
    });

    if (r.task) await scheduleWarning(tx, ctx, r.task, now);
    return session;
  });
}

async function scheduleWarning(tx: Tx, ctx: Ctx, w: WorkItemRow, now: Date) {
  if (!w.estimateMinutes || !w.estimateSetAt || w.estimateWarningSentAt) return;
  const sessions = await tx
    .select({ startedAt: workItemSession.startedAt, endedAt: workItemSession.endedAt })
    .from(workItemSession)
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.workItemId, w.id),
      ),
    );
  const delay = estimateWarnDelayMs(w.estimateMinutes, activeMs(sessions, now));
  if (delay === null) return;
  const jobId = await scheduleEstimateWarning(
    {
      organizationId: ctx.organizationId,
      workItemId: w.id,
      userId: ctx.userId,
      estimateSetAt: w.estimateSetAt.toISOString(),
    },
    delay,
    w.estimateWarningJobId,
  );
  if (jobId)
    await tx
      .update(workItem)
      .set({ estimateWarningJobId: jobId, updatedAt: now })
      .where(eq(workItem.id, w.id));
}

/** Pause the caller's running timer (any target), or the one on `target` if given. */
export async function pauseTimer(ctx: Ctx, target?: TimerTarget) {
  return db.transaction(async (tx) => {
    const open = await tx
      .select()
      .from(workItemSession)
      .where(
        and(
          eq(workItemSession.organizationId, ctx.organizationId),
          eq(workItemSession.userId, ctx.userId),
          isNull(workItemSession.endedAt),
        ),
      )
      .for("update");
    const s = target
      ? open.find((o) =>
          target.kind === "task"
            ? o.workItemId === target.workItemId
            : target.kind === "bug"
              ? o.defectId === target.defectId
              : o.kind === "stage" && o.pageId === target.pageId,
        )
      : open[0];
    if (!s) throw new ValidationError("Nothing is running");
    const now = new Date();
    const closed = await endSession(tx, s, "pause", now);
    await clearWarningFor(tx, s);
    const a = auditEntity(s);
    const p = await tx.query.page.findFirst({
      columns: { projectId: true },
      where: and(eq(page.id, s.pageId), eq(page.organizationId, ctx.organizationId)),
    });
    const idle = closed.endReason === "idle";
    await recordAudit(tx, ctx, {
      entity: a.entity,
      entityId: a.entityId,
      action:
        s.kind === "task"
          ? idle
            ? "work_item.idle_stop"
            : "work_item.pause"
          : idle
            ? "timer.idle_stop"
            : "timer.pause",
      projectId: p?.projectId ?? null,
      pageId: s.pageId,
      after: { pausedAt: now.toISOString(), ...sessionAuditView(closed) },
    });
    return closed;
  });
}

/** Task-shaped wrappers kept for the existing task list and tests. */
export async function startWorkItem(ctx: Ctx, itemId: string) {
  return startTimer(ctx, { kind: "task", workItemId: itemId });
}
export async function resumeWorkItem(ctx: Ctx, itemId: string) {
  return startWorkItem(ctx, itemId);
}
export async function pauseWorkItem(ctx: Ctx, itemId: string) {
  // Same visibility and permission check as every task action (other org → not found).
  await db.transaction((tx) => lockItem(tx, ctx, itemId));
  try {
    return await pauseTimer(ctx, { kind: "task", workItemId: itemId });
  } catch (e) {
    if (e instanceof ValidationError) throw new ValidationError("This task is not running");
    throw e;
  }
}

/* ---------- Closing sessions from other changes ---------- */

export type SessionScope =
  { workItemId: string } | { defectId: string } | { pageId: string; stage: Stage };

/**
 * Close open sessions on a target because the work moved on (task done, bug fixed, page
 * changed stage, someone reassigned). `onlyUserId` / `exceptUserId` narrow whose clocks stop.
 */
export async function closeOpenSessions(
  tx: Tx,
  ctx: Pick<Ctx, "organizationId">,
  scope: SessionScope,
  reason: SessionEndReason,
  now: Date,
  opts: { exceptUserId?: string | null; onlyUserId?: string | null } = {},
) {
  const target =
    "workItemId" in scope
      ? eq(workItemSession.workItemId, scope.workItemId)
      : "defectId" in scope
        ? eq(workItemSession.defectId, scope.defectId)
        : and(
            eq(workItemSession.pageId, scope.pageId),
            eq(workItemSession.kind, "stage"),
            eq(workItemSession.stage, scope.stage),
          );
  const open = await tx
    .select()
    .from(workItemSession)
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        target,
        isNull(workItemSession.endedAt),
        opts.exceptUserId ? ne(workItemSession.userId, opts.exceptUserId) : undefined,
        opts.onlyUserId ? eq(workItemSession.userId, opts.onlyUserId) : undefined,
      ),
    );
  const closed: SessionRow[] = [];
  for (const s of open) {
    closed.push(await endSession(tx, s, reason, now));
    await clearWarningFor(tx, s);
  }
  return closed;
}

/**
 * Close one open session. If nobody has been seen for IDLE_STOP_MS it ends at the last sign
 * of life with reason `idle` — whatever closed it — so away time is never clocked.
 */
async function endSession(tx: Tx, s: SessionRow, reason: SessionEndReason, now: Date) {
  const end = sessionEnd(s, now);
  const [row] = await tx
    .update(workItemSession)
    .set({ endedAt: end.endedAt, endReason: end.idle ? "idle" : reason, updatedAt: now })
    .where(and(eq(workItemSession.id, s.id), isNull(workItemSession.endedAt)))
    .returning();
  return row ?? s;
}

export function sessionAuditView(s: SessionRow) {
  return {
    sessionId: s.id,
    kind: s.kind,
    userId: s.userId,
    startedAt: s.startedAt.toISOString(),
    endedAt: s.endedAt?.toISOString() ?? null,
    endReason: s.endReason,
    verifiedMs: s.verifiedMs,
    heartbeatCount: s.heartbeatCount,
  };
}

/** Cancel a pending estimate warning when the task's session stops. */
async function clearWarningFor(tx: Tx, s: Pick<SessionRow, "workItemId">) {
  if (!s.workItemId) return;
  const w = await tx.query.workItem.findFirst({
    columns: { id: true, estimateWarningJobId: true },
    where: eq(workItem.id, s.workItemId),
  });
  if (w) await clearWarning(tx, w);
}

export async function clearWarning(tx: Tx, w: { id: string; estimateWarningJobId: string | null }) {
  if (w.estimateWarningJobId) await cancelEstimateWarningJob(w.estimateWarningJobId);
  await tx
    .update(workItem)
    .set({ estimateWarningJobId: null, updatedAt: new Date() })
    .where(eq(workItem.id, w.id));
}

/* ---------- Running timer, heartbeats, idle stop ---------- */

/** The caller's running timer, for the header chip and floating window. */
export async function getMyRunningTask(ctx: Ctx) {
  // Close a forgotten timer before reporting it, even when the job worker isn't running.
  await stopIdleSessions(new Date(), { organizationId: ctx.organizationId, userId: ctx.userId });
  const [row] = await db
    .select({
      sessionId: workItemSession.id,
      kind: workItemSession.kind,
      stage: workItemSession.stage,
      startedAt: workItemSession.startedAt,
      lastAliveAt: workItemSession.lastAliveAt,
      activitySource: workItemSession.activitySource,
      workItemId: workItemSession.workItemId,
      defectId: workItemSession.defectId,
      taskTitle: workItem.title,
      estimateMinutes: workItem.estimateMinutes,
      bugKey: defect.key,
      bugTitle: defect.title,
      pageId: page.id,
      pageKey: page.key,
      pageName: page.name,
      projectId: page.projectId,
    })
    .from(workItemSession)
    .innerJoin(
      page,
      and(eq(page.id, workItemSession.pageId), eq(page.organizationId, ctx.organizationId)),
    )
    .leftJoin(workItem, eq(workItem.id, workItemSession.workItemId))
    .leftJoin(defect, eq(defect.id, workItemSession.defectId))
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.userId, ctx.userId),
        isNull(workItemSession.endedAt),
      ),
    )
    .limit(1);
  if (!row) return null;

  const scope =
    row.kind === "task" && row.workItemId
      ? eq(workItemSession.workItemId, row.workItemId)
      : row.kind === "bug" && row.defectId
        ? and(eq(workItemSession.defectId, row.defectId), eq(workItemSession.userId, ctx.userId))
        : and(
            eq(workItemSession.pageId, row.pageId),
            eq(workItemSession.kind, "stage"),
            eq(workItemSession.userId, ctx.userId),
            row.stage ? eq(workItemSession.stage, row.stage) : undefined,
          );
  const sessions = await db
    .select({ startedAt: workItemSession.startedAt, endedAt: workItemSession.endedAt })
    .from(workItemSession)
    .where(and(eq(workItemSession.organizationId, ctx.organizationId), scope));
  const now = new Date();
  const target: TimerTarget =
    row.kind === "task" && row.workItemId
      ? { kind: "task", workItemId: row.workItemId }
      : row.kind === "bug" && row.defectId
        ? { kind: "bug", defectId: row.defectId }
        : { kind: "stage", pageId: row.pageId };
  const title =
    row.kind === "task"
      ? (row.taskTitle ?? "Task")
      : row.kind === "bug"
        ? `${row.bugKey ?? "Bug"} ${row.bugTitle ?? ""}`.trim()
        : `${row.stage && isTimedStage(row.stage) ? STAGE_WORK_LABEL[row.stage] : "Work"} · ${row.pageName}`;
  return {
    kind: row.kind,
    target,
    /** Kept for older callers: the task id when timing a task. */
    workItemId: row.workItemId ?? "",
    title,
    estimateMinutes: row.kind === "task" ? row.estimateMinutes : null,
    pageId: row.pageId,
    pageKey: row.pageKey,
    pageName: row.pageName,
    projectId: row.projectId,
    runningSince: row.startedAt,
    activeMs: activeMs(sessions, now),
    lastSignOfLife: lastSignOfLife(row),
    activitySource: row.activitySource,
    /** How long without activity before the server stops this timer. */
    idleStopMinutes: Math.round(idleStopMs() / 60_000),
  };
}

export type RunningTask = NonNullable<Awaited<ReturnType<typeof getMyRunningTask>>>;

/**
 * One heartbeat from the caller's browser. Updates proof counters on their open session and
 * returns the running timer (or null — e.g. it was just stopped for inactivity).
 */
export async function recordHeartbeat(
  ctx: Ctx,
  input: { signal: HeartbeatSignal; source: ActivitySource },
  now = new Date(),
) {
  await db.transaction(async (tx) => {
    const [open] = await tx
      .select()
      .from(workItemSession)
      .where(
        and(
          eq(workItemSession.organizationId, ctx.organizationId),
          eq(workItemSession.userId, ctx.userId),
          isNull(workItemSession.endedAt),
        ),
      )
      .for("update");
    if (!open) return;
    // Stale: leave it for the idle stop — a late beat must not revive away time.
    if (sessionEnd(open, now).idle) return;
    const next = applyHeartbeat(open, now, input.signal);
    await tx
      .update(workItemSession)
      .set({
        ...next,
        activitySource:
          open.activitySource === "system" || input.source === "system" ? "system" : "tab",
        updatedAt: now,
      })
      .where(eq(workItemSession.id, open.id));
  });
  return getMyRunningTask(ctx);
}

/**
 * Stop every open session with no sign of life for IDLE_STOP_MS, ending it at that last sign.
 * Runs every minute from the job worker, and lazily for one user on their next request.
 */
/**
 * When to warn before the idle stop: 5 min ahead for long limits, halfway for short ones — but
 * never sooner than 3 min, since normal gaps between heartbeats are up to 2.5 min. Null = the
 * limit is too short for a warning (the open page still warns on its own).
 */
export function idleWarnAfterMs(idleMs = idleStopMs()): number | null {
  const at = Math.max(
    idleMs >= 10 * 60_000 ? idleMs - 5 * 60_000 : Math.floor(idleMs / 2),
    3 * 60_000,
  );
  return at < idleMs ? at : null;
}

/**
 * "Are you still working?" — sent (with a desktop push) to people whose running timer has had no
 * activity for a while but isn't stopped yet. Once per quiet spell: a new warning needs new activity.
 */
export async function warnIdleSessions(
  now = new Date(),
  scope?: { organizationId: string; userId: string },
) {
  const idleMs = idleStopMs();
  const warnAfter = idleWarnAfterMs(idleMs);
  if (warnAfter === null) return 0;
  const warnFrom = new Date(now.getTime() - warnAfter);
  const stopAt = new Date(now.getTime() - idleMs);
  const alive = sql`coalesce(${workItemSession.lastAliveAt}, ${workItemSession.startedAt})`;
  const quiet = await db
    .select({
      id: workItemSession.id,
      organizationId: workItemSession.organizationId,
      userId: workItemSession.userId,
      pageId: workItemSession.pageId,
      aliveAt: sql<Date>`${alive}`.mapWith((v: string | Date) => new Date(v)),
    })
    .from(workItemSession)
    .where(
      and(
        isNull(workItemSession.endedAt),
        sql`${alive} < ${warnFrom.toISOString()}::timestamptz`,
        sql`${alive} >= ${stopAt.toISOString()}::timestamptz`,
        scope ? eq(workItemSession.organizationId, scope.organizationId) : undefined,
        scope ? eq(workItemSession.userId, scope.userId) : undefined,
      ),
    );
  let warned = 0;
  for (const q of quiet) {
    const done = await db.transaction(async (tx) => {
      const already = await tx.query.notification.findFirst({
        columns: { id: true },
        where: and(
          eq(notification.organizationId, q.organizationId),
          eq(notification.userId, q.userId),
          eq(notification.kind, "timer.idle_warning"),
          gt(notification.createdAt, q.aliveAt),
        ),
      });
      if (already) return false;
      const p = await tx.query.page.findFirst({
        columns: { id: true, projectId: true, key: true },
        where: and(eq(page.id, q.pageId), eq(page.organizationId, q.organizationId)),
      });
      const left = Math.max(1, Math.round((q.aliveAt.getTime() + idleMs - now.getTime()) / 60_000));
      await notify(tx, { organizationId: q.organizationId, userId: "" }, [q.userId], {
        kind: "timer.idle_warning",
        title: "Are you still working?",
        body: `No activity on your computer. Your timer on ${p?.key ?? "your work"} stops in about ${left} min unless you're back.`,
        href: p ? `/projects/${p.projectId}?page=${p.id}` : null,
      });
      return true;
    });
    if (done) warned += 1;
  }
  return warned;
}

export async function stopIdleSessions(
  now = new Date(),
  scope?: { organizationId: string; userId: string },
) {
  const idleMs = idleStopMs();
  const cutoff = new Date(now.getTime() - idleMs);
  const stale = await db
    .select({ id: workItemSession.id })
    .from(workItemSession)
    .where(
      and(
        isNull(workItemSession.endedAt),
        sql`coalesce(${workItemSession.lastAliveAt}, ${workItemSession.startedAt}) < ${cutoff.toISOString()}::timestamptz`,
        scope ? eq(workItemSession.organizationId, scope.organizationId) : undefined,
        scope ? eq(workItemSession.userId, scope.userId) : undefined,
      ),
    );
  let stopped = 0;
  for (const { id } of stale) {
    const done = await db.transaction(async (tx) => {
      const [s] = await tx
        .select()
        .from(workItemSession)
        .where(and(eq(workItemSession.id, id), isNull(workItemSession.endedAt)))
        .for("update");
      if (!s || !sessionEnd(s, now).idle) return false;
      const p = await tx.query.page.findFirst({
        columns: { id: true, projectId: true, key: true },
        where: and(eq(page.id, s.pageId), eq(page.organizationId, s.organizationId)),
      });
      const closed = await endSession(tx, s, "pause", now);
      await clearWarningFor(tx, s);
      const a = auditEntity(s);
      await recordAudit(
        tx,
        { organizationId: s.organizationId, userId: null },
        {
          actorType: "automation",
          entity: a.entity,
          entityId: a.entityId,
          action: s.kind === "task" ? "work_item.idle_stop" : "timer.idle_stop",
          projectId: p?.projectId ?? null,
          pageId: s.pageId,
          after: sessionAuditView(closed),
          reason: `No activity for ${minutesText(idleMs)}`,
        },
      );
      const clocked = closed.endedAt ? closed.endedAt.getTime() - closed.startedAt.getTime() : 0;
      await notify(tx, { organizationId: s.organizationId, userId: "" }, [s.userId], {
        kind: "timer.idle_stop",
        title: `Timer stopped on ${p?.key ?? "your work"} — no activity`,
        body: `No activity for ${minutesText(idleMs)}, so the session ends at your last activity (${formatActive(clocked)} clocked). Correct it with a reason if that's wrong.`,
        href: p ? `/projects/${p.projectId}?page=${p.id}` : null,
      });
      return true;
    });
    if (done) stopped += 1;
  }
  return stopped;
}

/* ---------- Corrections and missed time ---------- */

/**
 * Correct the end of one of your own closed sessions (e.g. forgot to pause). Needs a reason,
 * keeps the original end, marks the session adjusted and tells the discipline lead.
 */
export async function adjustWorkItemSession(
  ctx: Ctx,
  sessionId: string,
  input: { endedAt: Date; reason: string },
  now = new Date(),
) {
  const reason = checkReason(input.reason);
  if (Number.isNaN(input.endedAt.getTime())) throw new ValidationError("Pick a valid end time");

  return db.transaction(async (tx) => {
    const [s] = await tx
      .select()
      .from(workItemSession)
      .where(
        and(
          eq(workItemSession.id, sessionId),
          eq(workItemSession.organizationId, ctx.organizationId),
        ),
      )
      .for("update");
    if (!s) throw new NotFoundError("Session");
    const p = await loadPage(tx, ctx, s.pageId);
    const scoped = await projectCtx(ctx, p.projectId);
    if (s.userId !== ctx.userId)
      throw new ForbiddenError("checklist:implementation", "You can only correct your own time");
    if (!s.endedAt) throw new ValidationError("Pause the timer before correcting this session");
    if (now.getTime() - s.startedAt.getTime() > ADJUST_WINDOW_MS)
      throw new ValidationError("Sessions older than 7 days can't be corrected");
    if (input.endedAt.getTime() <= s.startedAt.getTime())
      throw new ValidationError("The end must be after the start");
    if (input.endedAt.getTime() > now.getTime())
      throw new ValidationError("The end can't be in the future");
    await assertNoOverlap(tx, ctx, s.startedAt, input.endedAt, s.id);

    const [row] = await tx
      .update(workItemSession)
      .set({
        endedAt: input.endedAt,
        originalEndedAt: s.originalEndedAt ?? s.endedAt,
        adjustedAt: now,
        adjustedById: ctx.userId,
        adjustReason: reason,
        updatedAt: now,
      })
      .where(eq(workItemSession.id, s.id))
      .returning();
    if (!row) throw new Error("Update failed");
    const a = auditEntity(s);
    await recordAudit(tx, scoped, {
      entity: a.entity,
      entityId: a.entityId,
      action: s.kind === "task" ? "work_item.session_adjust" : "timer.session_adjust",
      projectId: p.projectId,
      pageId: s.pageId,
      before: { sessionId: s.id, endedAt: s.endedAt.toISOString() },
      after: { sessionId: s.id, endedAt: input.endedAt.toISOString() },
      reason,
    });
    const before = s.endedAt.getTime() - s.startedAt.getTime();
    const after = input.endedAt.getTime() - s.startedAt.getTime();
    await notify(tx, ctx, await leadsForSession(tx, ctx, s, p.projectId), {
      kind: "work_item.session_adjust",
      title: `Time corrected on ${p.key}`,
      body: `${formatActive(before)} → ${formatActive(after)}. Reason: ${reason}`,
      href: `/projects/${p.projectId}?page=${p.id}`,
    });
    return row;
  });
}

/**
 * Add time you forgot to clock (within 7 days, at most 12 hours, no overlap with your other
 * sessions). Stored as a manual session: counted as clocked, never as verified, flagged to
 * the lead and audited.
 */
export async function addMissedTime(
  ctx: Ctx,
  target: TimerTarget,
  input: { startedAt: Date; endedAt: Date; reason: string },
  now = new Date(),
) {
  const reason = checkReason(input.reason);
  const { startedAt, endedAt } = input;
  if (Number.isNaN(startedAt.getTime()) || Number.isNaN(endedAt.getTime()))
    throw new ValidationError("Pick valid start and end times");
  if (endedAt.getTime() <= startedAt.getTime())
    throw new ValidationError("The end must be after the start");
  if (endedAt.getTime() > now.getTime())
    throw new ValidationError("The end can't be in the future");
  if (now.getTime() - startedAt.getTime() > ADJUST_WINDOW_MS)
    throw new ValidationError("Missed time can only be added for the last 7 days");
  if (endedAt.getTime() - startedAt.getTime() > MANUAL_MAX_MS)
    throw new ValidationError("Add at most 12 hours at a time");

  return db.transaction(async (tx) => {
    const r = await resolveTarget(tx, ctx, target, { forManual: true });
    await assertNoOverlap(tx, ctx, startedAt, endedAt, null);
    const [row] = await tx
      .insert(workItemSession)
      .values({
        organizationId: ctx.organizationId,
        pageId: r.pageId,
        kind: r.kind,
        workItemId: r.workItemId,
        defectId: r.defectId,
        stage: r.stage ?? (target.kind === "stage" ? await currentStage(tx, ctx, r.pageId) : null),
        userId: ctx.userId,
        manual: true,
        startedAt,
        endedAt,
        endReason: "pause",
        adjustedAt: now,
        adjustedById: ctx.userId,
        adjustReason: reason,
      })
      .returning();
    if (!row) throw new Error("Insert failed");
    const a = auditEntity(r);
    await recordAudit(tx, r.scoped, {
      entity: a.entity,
      entityId: a.entityId,
      action: "timer.manual_add",
      projectId: r.projectId,
      pageId: r.pageId,
      after: sessionAuditView(row),
      reason,
    });
    await notify(tx, ctx, await leadsFor(tx, ctx.organizationId, r.projectId, r.leadRole), {
      kind: "timer.manual_add",
      title: `Missed time added on ${r.pageKey}: ${r.title}`,
      body: `${formatActive(endedAt.getTime() - startedAt.getTime())} added by hand (not verified). Reason: ${reason}`,
      href: `/projects/${r.projectId}?page=${r.pageId}`,
    });
    return row;
  });
}

async function currentStage(tx: Tx, ctx: Ctx, pageId: string) {
  const p = await loadPage(tx, ctx, pageId);
  return p.stage;
}

function checkReason(raw: string) {
  const reason = raw.trim();
  if (!reason) throw new ValidationError("Say why the time is being corrected");
  if (reason.length > 500) throw new ValidationError("Keep the reason under 500 characters");
  return reason;
}

async function loadPage(tx: Tx, ctx: Ctx, pageId: string) {
  const p = await tx.query.page.findFirst({
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  return p;
}

/** A person can't be clocked twice at once: refuse ranges overlapping their other sessions. */
async function assertNoOverlap(tx: Tx, ctx: Ctx, start: Date, end: Date, ignoreId: string | null) {
  const [clash] = await tx
    .select({ id: workItemSession.id })
    .from(workItemSession)
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.userId, ctx.userId),
        ignoreId ? ne(workItemSession.id, ignoreId) : undefined,
        lt(workItemSession.startedAt, end),
        or(isNull(workItemSession.endedAt), gt(workItemSession.endedAt, start)),
      ),
    )
    .limit(1);
  if (clash) throw new ValidationError("That overlaps another of your sessions");
}

async function leadsForSession(tx: Tx, ctx: Ctx, s: SessionRow, projectId: string) {
  if (s.kind === "task") return developerLeads(tx, ctx.organizationId, projectId);
  if (s.kind === "bug") {
    const d = await tx.query.defect.findFirst({
      columns: { assigneeId: true },
      where: eq(defect.id, s.defectId ?? ""),
    });
    return leadsFor(
      tx,
      ctx.organizationId,
      projectId,
      d?.assigneeId === s.userId ? "developer" : "qa",
    );
  }
  const role = s.stage && isTimedStage(s.stage) ? STAGE_ROLE[s.stage] : null;
  return leadsFor(tx, ctx.organizationId, projectId, role);
}

/* ---------- What can I start? ---------- */

export type MyWorkItem = {
  target: TimerTarget;
  kind: SessionKind;
  title: string;
  pageKey: string;
  pageName: string;
  projectId: string;
  pageId: string;
  /** Why it can't be started in one click (e.g. a task with no estimate yet). */
  blockedReason: string | null;
};

/**
 * Work currently on the caller's plate, for one-click start in the chip, floating timer and
 * "no timer running" reminders: pages whose current stage they hold, open bugs assigned to
 * them (or waiting on their retest), and their open tasks.
 */
export async function listMyWork(ctx: Ctx, limit = 12): Promise<MyWorkItem[]> {
  const me = ctx.userId;
  const org = ctx.organizationId;
  // Pages where I was added beside the main holder, in the stage that slot works.
  const extras = await myExtraPages(org, me);
  const extraIn = (
    stage: "design" | "development" | "qa",
    slot: "designer" | "developer" | "qa",
  ) => {
    const ids = extras.filter((e) => e.slot === slot).map((e) => e.pageId);
    return ids.length ? and(eq(page.stage, stage), inArray(page.id, ids)) : undefined;
  };
  const [stages, bugs, tasks] = await Promise.all([
    db
      .select({
        id: page.id,
        key: page.key,
        name: page.name,
        projectId: page.projectId,
        stage: page.stage,
      })
      .from(page)
      .where(
        and(
          eq(page.organizationId, org),
          or(
            and(eq(page.stage, "design"), eq(page.designerId, me)),
            and(eq(page.stage, "development"), eq(page.developerId, me)),
            and(eq(page.stage, "qa"), eq(page.qaId, me)),
            and(eq(page.stage, "internal_review"), eq(page.ownerId, me)),
            extraIn("design", "designer"),
            extraIn("development", "developer"),
            extraIn("qa", "qa"),
          ),
        ),
      )
      .orderBy(desc(page.updatedAt))
      .limit(limit),
    db
      .select({
        id: defect.id,
        key: defect.key,
        title: defect.title,
        pageId: page.id,
        pageKey: page.key,
        pageName: page.name,
        projectId: page.projectId,
      })
      .from(defect)
      .innerJoin(page, and(eq(page.id, defect.pageId), eq(page.organizationId, org)))
      .where(
        and(
          eq(defect.organizationId, org),
          or(
            and(
              eq(defect.assigneeId, me),
              inArray(defect.status, ["open", "in_progress", "reopened"]),
            ),
            and(eq(defect.reportedById, me), inArray(defect.status, ["fixed", "retest"])),
          ),
        ),
      )
      .orderBy(desc(defect.updatedAt))
      .limit(limit),
    db
      .select({
        id: workItem.id,
        title: workItem.title,
        estimateMinutes: workItem.estimateMinutes,
        pageId: page.id,
        pageKey: page.key,
        pageName: page.name,
        projectId: page.projectId,
      })
      .from(workItem)
      .innerJoin(page, and(eq(page.id, workItem.pageId), eq(page.organizationId, org)))
      .where(
        and(
          eq(workItem.organizationId, org),
          eq(workItem.assigneeId, me),
          eq(workItem.done, false),
          eq(workItem.excluded, false),
        ),
      )
      .orderBy(desc(workItem.updatedAt))
      .limit(limit),
  ]);
  const out: MyWorkItem[] = [
    ...stages.flatMap((p) =>
      isTimedStage(p.stage)
        ? [
            {
              target: { kind: "stage", pageId: p.id } as const,
              kind: "stage" as const,
              title: `${STAGE_WORK_LABEL[p.stage]} · ${p.name}`,
              pageKey: p.key,
              pageName: p.name,
              projectId: p.projectId,
              pageId: p.id,
              blockedReason: null,
            },
          ]
        : [],
    ),
    ...bugs.map((b) => ({
      target: { kind: "bug", defectId: b.id } as const,
      kind: "bug" as const,
      title: `${b.key} ${b.title}`,
      pageKey: b.pageKey,
      pageName: b.pageName,
      projectId: b.projectId,
      pageId: b.pageId,
      blockedReason: null,
    })),
    ...tasks.map((t) => ({
      target: { kind: "task", workItemId: t.id } as const,
      kind: "task" as const,
      title: t.title,
      pageKey: t.pageKey,
      pageName: t.pageName,
      projectId: t.projectId,
      pageId: t.pageId,
      blockedReason: t.estimateMinutes ? null : "Add an estimate first",
    })),
  ];
  return out.slice(0, limit);
}

/** Notification copy helper: "Development" for a stage, used by gates and assignments. */
export function stageWorkLabel(stage: Stage) {
  return isTimedStage(stage) ? STAGE_WORK_LABEL[stage] : STAGE_LABEL[stage];
}

/**
 * "Start timer" on a notice (bell or desktop alert): starts the work the notice handed over,
 * pausing whatever was running, and marks the notice read. Only the recipient can use it.
 */
export async function startFromNotification(ctx: Ctx, notificationId: string) {
  const n = await db.query.notification.findFirst({
    where: and(
      eq(notification.id, notificationId),
      eq(notification.organizationId, ctx.organizationId),
      eq(notification.userId, ctx.userId),
    ),
  });
  if (!n) throw new NotFoundError("Notification");
  if (!n.startTarget) throw new ValidationError("This notice has nothing to start");
  const session = await startTimer(ctx, n.startTarget);
  await db
    .update(notification)
    .set({ readAt: n.readAt ?? new Date() })
    .where(eq(notification.id, n.id));
  return { session, href: n.href };
}

/**
 * Stage work on one page for the side panel: the timed stage, whether the viewer may time it
 * (they hold the stage, or share its discipline on the project), and every stage session.
 */
export async function getStageWork(ctx: Ctx, scoped: Ctx, pageId: string) {
  const p = await db.query.page.findFirst({
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  const sessions = await db
    .select({
      id: workItemSession.id,
      userId: workItemSession.userId,
      userName: user.name,
      stage: workItemSession.stage,
      startedAt: workItemSession.startedAt,
      endedAt: workItemSession.endedAt,
      endReason: workItemSession.endReason,
      heartbeatCount: workItemSession.heartbeatCount,
      verifiedMs: workItemSession.verifiedMs,
      activitySource: workItemSession.activitySource,
      originalEndedAt: workItemSession.originalEndedAt,
      adjustedAt: workItemSession.adjustedAt,
      adjustReason: workItemSession.adjustReason,
      manual: workItemSession.manual,
    })
    .from(workItemSession)
    .leftJoin(user, eq(user.id, workItemSession.userId))
    .where(
      and(
        eq(workItemSession.organizationId, ctx.organizationId),
        eq(workItemSession.pageId, pageId),
        eq(workItemSession.kind, "stage"),
      ),
    )
    .orderBy(asc(workItemSession.startedAt));
  if (!isTimedStage(p.stage))
    return { stage: null, label: null, canTime: false, holderName: null, sessions };
  const slot = STAGE_SLOT[p.stage];
  const holder = p[PAGE_SLOT_FIELD[slot]];
  const role = STAGE_ROLE[p.stage];
  const holders =
    slot === "owner"
      ? holder
        ? [holder]
        : []
      : await slotHolders(db, ctx.organizationId, p.id, slot, holder);
  // Same rule as starting the timer: a holder, or a project member of the stage's discipline.
  const sameRole =
    role !== null &&
    (scoped.role === role ||
      !!(await db.query.projectMember.findFirst({
        columns: { id: true },
        where: and(
          eq(projectMember.organizationId, ctx.organizationId),
          eq(projectMember.projectId, p.projectId),
          eq(projectMember.userId, ctx.userId),
          eq(projectMember.role, role),
        ),
      })));
  const canTime = holders.includes(ctx.userId) || sameRole;
  const names = holders.length
    ? await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, holders))
    : [];
  const holderName =
    holders
      .map((id) => names.find((n) => n.id === id)?.name)
      .filter((n): n is string => !!n)
      .join(", ") || null;
  return { stage: p.stage, label: STAGE_WORK_LABEL[p.stage], canTime, holderName, sessions };
}

function minutesText(ms: number) {
  const m = Math.round(ms / 60_000);
  return `${m} ${m === 1 ? "minute" : "minutes"}`;
}
