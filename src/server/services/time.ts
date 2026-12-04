import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { type Ctx, ForbiddenError, assertCan } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, page, user, workItem, workItemSession } from "@/server/db/schema";
import { STAGES, type SessionKind, type Stage } from "@/server/db/schema/enums";
import {
  type AssignmentChange,
  type ResponsibleSlot,
  STAGE_SLOT,
  type StageMove,
  TIMED_STAGES,
  type TaskTiming,
  type TimedStage,
  average,
  finishedAt,
  holderAt,
  proofSummary,
  segmentMs,
  type SessionSegment,
  reworkRounds,
  spanMs,
  stageSpans,
  taskTiming,
} from "@/lib/time";
import { projectCtx } from "./access";
import { canSeeTeamTime } from "./team-time";
import { NotFoundError } from "./errors";

/**
 * Time on page: stage cycle time from the audit log (calendar elapsed), plus active task time
 * from work_item_session segments. Nothing here is typed in as hours worked.
 */

const TIMING_ACTIONS = ["stage.advance", "stage.rework", "page.assign_role", "page.assign_owner"];

type PageRow = {
  id: string;
  key: string;
  name: string;
  stage: Stage;
  createdAt: Date;
  ownerId: string | null;
  designerId: string | null;
  developerId: string | null;
  qaId: string | null;
};

const CURRENT_FIELD = {
  designer: "designerId",
  developer: "developerId",
  qa: "qaId",
  owner: "ownerId",
} as const satisfies Record<ResponsibleSlot, keyof PageRow>;

export type TimedSpan = {
  stage: TimedStage;
  start: Date;
  end: Date | null;
  ms: number;
  viaRework: boolean;
  personId: string | null;
  personName: string | null;
};

export type PageTimeline = {
  id: string;
  key: string;
  name: string;
  stage: Stage;
  spans: TimedSpan[];
  totals: Record<TimedStage, { ms: number; visits: number }>;
  reworkRounds: number;
  finishedAt: Date | null;
  elapsedMs: number;
};

export type TaskSessionTime = SessionSegment & {
  kind: SessionKind;
  manual: boolean;
  /** What was timed: the task id, bug id, or "pageId:stage" for stage work. */
  ref: string;
  userId: string;
  userName: string | null;
  endReason: string | null;
  adjusted: boolean;
};

export type TaskTime = {
  sessions: TaskSessionTime[];
  id: string;
  pageId: string;
  title: string;
  timing: TaskTiming;
  estimateMinutes: number | null;
  startedAt: Date | null;
  completedAt: Date | null;
  startedById: string | null;
  startedByName: string | null;
};

export async function getPageTime(ctx: Ctx, pageId: string, now = new Date()) {
  const p = await db.query.page.findFirst({
    columns: { projectId: true },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, p.projectId);
  assertCan(scoped, "audit:read");

  const { timelines, tasks } = await loadTimelines(ctx, p.projectId, [pageId], now);
  const timeline = timelines[0];
  if (!timeline) throw new NotFoundError("Page");
  return { timeline, tasks };
}

export type PersonStageTime = {
  personId: string;
  name: string;
  stage: TimedStage;
  /** Pages this person carried through the stage that have since moved on. */
  pagesFinished: number;
  avgMsPerPage: number | null;
  pagesInProgress: number;
  /** Stretches in this stage that started because the page was sent back. */
  reworkStretches: number;
};

/**
 * Active time per person, from the sessions they ran themselves (not from who pressed Start
 * first). Clocked = Start→Pause; verified = heartbeat-backed; no data = sessions with no
 * heartbeat at all (unknown, not zero).
 */
export type PersonTaskTime = {
  personId: string;
  name: string;
  tasksWorked: number;
  sessions: number;
  clockedMs: number;
  verifiedMs: number;
  unverifiedMs: number;
  noDataMs: number;
  /** Clocked time split by what was timed: tasks, bugs, stage work. */
  byKind: Record<SessionKind, number>;
  /** Sessions whose end was corrected. */
  adjustedSessions: number;
  /** Sessions added by hand afterwards ("forgot to start"). */
  manualSessions: number;
  idleStops: number;
  tasksRunning: number;
  tasksOverEstimate: number;
};

/** Project-wide view for PMs: cycle time per page/person, and active task time. */
export async function getProjectTime(ctx: Ctx, projectId: string, now = new Date()) {
  if (!(await canSeeTeamTime(ctx, projectId)))
    throw new ForbiddenError("project:manage", "Only PMs, BAs and team leads can see team time");

  const rows = await db
    .select({ id: page.id })
    .from(page)
    .where(and(eq(page.organizationId, ctx.organizationId), eq(page.projectId, projectId)))
    .orderBy(asc(page.key));
  const { timelines, tasks, workSessions } = await loadTimelines(
    ctx,
    projectId,
    rows.map((r) => r.id),
    now,
  );

  // Per person and stage: closed stretches on pages that left the stage, open ones in progress.
  const byPersonStage = new Map<
    string,
    {
      personId: string;
      name: string;
      stage: TimedStage;
      finishedMs: Map<string, number>;
      inProgress: number;
      rework: number;
    }
  >();
  for (const t of timelines) {
    for (const s of t.spans) {
      if (!s.personId) continue;
      const key = `${s.personId}:${s.stage}`;
      const row = byPersonStage.get(key) ?? {
        personId: s.personId,
        name: s.personName ?? "Unknown person",
        stage: s.stage,
        finishedMs: new Map<string, number>(),
        inProgress: 0,
        rework: 0,
      };
      if (s.viaRework) row.rework += 1;
      if (s.end === null) row.inProgress += 1;
      else if (t.stage !== s.stage)
        row.finishedMs.set(t.id, (row.finishedMs.get(t.id) ?? 0) + s.ms);
      byPersonStage.set(key, row);
    }
  }
  const people: PersonStageTime[] = [...byPersonStage.values()]
    .map((r) => ({
      personId: r.personId,
      name: r.name,
      stage: r.stage,
      pagesFinished: r.finishedMs.size,
      avgMsPerPage: average([...r.finishedMs.values()]),
      pagesInProgress: r.inProgress,
      reworkStretches: r.rework,
    }))
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        TIMED_STAGES.indexOf(a.stage) - TIMED_STAGES.indexOf(b.stage),
    );

  const overTasks = new Set(
    tasks.filter((t) => "overEstimate" in t.timing && t.timing.overEstimate).map((t) => t.id),
  );
  const doneWithoutStart = tasks.filter((t) => t.timing.state === "finished_unknown_start").length;
  const byPerson = new Map<
    string,
    {
      name: string;
      segments: SessionSegment[];
      items: Set<string>;
      byKind: Record<SessionKind, number>;
      adjusted: number;
      manual: number;
      idle: number;
      running: number;
      over: Set<string>;
    }
  >();
  for (const sess of workSessions) {
    const row = byPerson.get(sess.userId) ?? {
      name: sess.userName ?? "Unknown person",
      segments: [],
      items: new Set<string>(),
      byKind: { task: 0, bug: 0, stage: 0 },
      adjusted: 0,
      manual: 0,
      idle: 0,
      running: 0,
      over: new Set<string>(),
    };
    row.segments.push(sess);
    row.items.add(`${sess.kind}:${sess.ref}`);
    row.byKind[sess.kind] += segmentMs(sess, now);
    if (sess.manual) row.manual += 1;
    else if (sess.adjusted) row.adjusted += 1;
    if (sess.endReason === "idle") row.idle += 1;
    if (sess.endedAt === null) row.running += 1;
    if (sess.kind === "task" && overTasks.has(sess.ref)) row.over.add(sess.ref);
    byPerson.set(sess.userId, row);
  }
  const taskPeople: PersonTaskTime[] = [...byPerson.entries()]
    .map(([personId, r]) => {
      const proof = proofSummary(r.segments, now);
      return {
        personId,
        name: r.name,
        tasksWorked: r.items.size,
        sessions: r.segments.length,
        ...proof,
        byKind: r.byKind,
        adjustedSessions: r.adjusted,
        manualSessions: r.manual,
        idleStops: r.idle,
        tasksRunning: r.running,
        tasksOverEstimate: r.over.size,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return { pages: timelines, people, taskPeople, doneWithoutStart, tasks };
}

async function loadTimelines(ctx: Ctx, projectId: string, pageIds: string[], now: Date) {
  if (pageIds.length === 0)
    return {
      timelines: [] as PageTimeline[],
      tasks: [] as TaskTime[],
      workSessions: [] as TaskSessionTime[],
    };
  const org = ctx.organizationId;
  const [pages, events, items] = await Promise.all([
    db
      .select({
        id: page.id,
        key: page.key,
        name: page.name,
        stage: page.stage,
        createdAt: page.createdAt,
        ownerId: page.ownerId,
        designerId: page.designerId,
        developerId: page.developerId,
        qaId: page.qaId,
      })
      .from(page)
      .where(
        and(eq(page.organizationId, org), eq(page.projectId, projectId), inArray(page.id, pageIds)),
      )
      .orderBy(asc(page.key)),
    db
      .select({
        pageId: auditEvent.pageId,
        action: auditEvent.action,
        before: auditEvent.before,
        after: auditEvent.after,
        createdAt: auditEvent.createdAt,
      })
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.organizationId, org),
          inArray(auditEvent.pageId, pageIds),
          inArray(auditEvent.action, TIMING_ACTIONS),
        ),
      )
      .orderBy(asc(auditEvent.createdAt)),
    db
      .select({
        id: workItem.id,
        pageId: workItem.pageId,
        title: workItem.title,
        done: workItem.done,
        excluded: workItem.excluded,
        startedAt: workItem.startedAt,
        startedById: workItem.startedById,
        completedAt: workItem.completedAt,
        estimateMinutes: workItem.estimateMinutes,
        createdAt: workItem.createdAt,
      })
      .from(workItem)
      .where(and(eq(workItem.organizationId, org), inArray(workItem.pageId, pageIds)))
      .orderBy(asc(workItem.createdAt)),
  ]);

  const sessionRows = await db
    .select({
      workItemId: workItemSession.workItemId,
      kind: workItemSession.kind,
      manual: workItemSession.manual,
      defectId: workItemSession.defectId,
      pageId: workItemSession.pageId,
      stage: workItemSession.stage,
      userId: workItemSession.userId,
      startedAt: workItemSession.startedAt,
      endedAt: workItemSession.endedAt,
      verifiedMs: workItemSession.verifiedMs,
      heartbeatCount: workItemSession.heartbeatCount,
      endReason: workItemSession.endReason,
      adjustedAt: workItemSession.adjustedAt,
    })
    .from(workItemSession)
    .where(and(eq(workItemSession.organizationId, org), inArray(workItemSession.pageId, pageIds)))
    .orderBy(asc(workItemSession.startedAt));

  const sessionsByItem = new Map<string, Omit<TaskSessionTime, "userName">[]>();
  const refOf = (s: {
    workItemId: string | null;
    defectId: string | null;
    pageId: string;
    stage: string | null;
  }) => s.workItemId ?? s.defectId ?? `${s.pageId}:${s.stage ?? ""}`;
  const toTime = (r: (typeof sessionRows)[number]) => ({
    kind: r.kind,
    manual: r.manual,
    ref: refOf(r),
    userId: r.userId,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    verifiedMs: r.verifiedMs,
    heartbeatCount: r.heartbeatCount,
    endReason: r.endReason,
    adjusted: r.adjustedAt !== null,
  });
  for (const r of sessionRows) {
    if (!r.workItemId) continue;
    const list = sessionsByItem.get(r.workItemId) ?? [];
    list.push(toTime(r));
    sessionsByItem.set(r.workItemId, list);
  }

  const movesByPage = new Map<string, StageMove[]>();
  const changesByPage = new Map<string, Record<ResponsibleSlot, AssignmentChange[]>>();
  for (const e of events) {
    if (!e.pageId) continue;
    if (e.action === "stage.advance" || e.action === "stage.rework") {
      const from = asStage(field(e.before, "stage"));
      const to = asStage(field(e.after, "stage"));
      if (!from || !to) continue;
      const list = movesByPage.get(e.pageId) ?? [];
      list.push({ at: e.createdAt, from, to, rework: e.action === "stage.rework" });
      movesByPage.set(e.pageId, list);
      continue;
    }
    const slot = e.action === "page.assign_owner" ? "owner" : asSlot(field(e.after, "slot"));
    if (!slot) continue;
    const key = slot === "owner" ? "ownerId" : "userId";
    const changes = changesByPage.get(e.pageId) ?? {
      designer: [],
      developer: [],
      qa: [],
      owner: [],
    };
    changes[slot].push({ at: e.createdAt, from: field(e.before, key), to: field(e.after, key) });
    changesByPage.set(e.pageId, changes);
  }

  const raw = pages.map((p) => {
    const moves = movesByPage.get(p.id) ?? [];
    const changes = changesByPage.get(p.id);
    const all = stageSpans(p.createdAt, moves, p.stage);
    const spans = all.flatMap((s) => {
      if (!isTimed(s.stage)) return [];
      const slot = STAGE_SLOT[s.stage];
      // Whoever held the slot when the stretch ended (or holds it now) is credited with it.
      const personId = holderAt(changes?.[slot] ?? [], s.end ?? now, p[CURRENT_FIELD[slot]]);
      return [
        {
          stage: s.stage,
          start: s.start,
          end: s.end,
          ms: spanMs(s, now),
          viaRework: s.viaRework,
          personId,
        },
      ];
    });
    const done = finishedAt(all, moves, p.stage);
    return { p, spans, moves, done };
  });

  const personIds = new Set<string>();
  for (const r of raw) for (const s of r.spans) if (s.personId) personIds.add(s.personId);
  for (const i of items) if (i.startedById) personIds.add(i.startedById);
  for (const s of sessionRows) personIds.add(s.userId);
  const names = new Map<string, string>();
  if (personIds.size > 0) {
    const nameRows = await db
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(inArray(user.id, [...personIds]));
    for (const u of nameRows) names.set(u.id, u.name);
  }

  const timelines: PageTimeline[] = raw.map(({ p, spans, moves, done }) => {
    const totals = Object.fromEntries(
      TIMED_STAGES.map((s) => [s, { ms: 0, visits: 0 }]),
    ) as PageTimeline["totals"];
    for (const s of spans) {
      totals[s.stage].ms += s.ms;
      totals[s.stage].visits += 1;
    }
    return {
      id: p.id,
      key: p.key,
      name: p.name,
      stage: p.stage,
      spans: spans.map((s) => ({
        ...s,
        personName: s.personId ? (names.get(s.personId) ?? null) : null,
      })),
      totals,
      reworkRounds: reworkRounds(moves),
      finishedAt: done,
      elapsedMs: Math.max(0, (done ?? now).getTime() - p.createdAt.getTime()),
    };
  });

  const tasks: TaskTime[] = items
    .filter((i) => !i.excluded)
    .map((i) => {
      const sessions = (sessionsByItem.get(i.id) ?? []).map((s) => ({
        ...s,
        userName: names.get(s.userId) ?? null,
      }));
      return {
        sessions,
        id: i.id,
        pageId: i.pageId,
        title: i.title,
        timing: taskTiming({ done: i.done, estimateMinutes: i.estimateMinutes, sessions }, now),
        estimateMinutes: i.estimateMinutes,
        startedAt: i.startedAt,
        completedAt: i.completedAt,
        startedById: i.startedById,
        startedByName: i.startedById ? (names.get(i.startedById) ?? null) : null,
      };
    });

  const workSessions: TaskSessionTime[] = sessionRows.map((r) => ({
    ...toTime(r),
    userName: names.get(r.userId) ?? null,
  }));
  return { timelines, tasks, workSessions };
}

function field(obj: unknown, key: string): string | null {
  if (typeof obj !== "object" || obj === null) return null;
  const v = (obj as Record<string, unknown>)[key];
  return typeof v === "string" ? v : null;
}

function asStage(v: string | null): Stage | null {
  return v && (STAGES as readonly string[]).includes(v) ? (v as Stage) : null;
}

function asSlot(v: string | null): Exclude<ResponsibleSlot, "owner"> | null {
  return v === "designer" || v === "developer" || v === "qa" ? v : null;
}

function isTimed(s: Stage): s is TimedStage {
  return s in STAGE_SLOT;
}
