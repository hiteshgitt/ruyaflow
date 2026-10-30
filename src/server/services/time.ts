import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { type Ctx, assertCan } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, page, user, workItem } from "@/server/db/schema";
import { STAGES, type Stage } from "@/server/db/schema/enums";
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
  reworkRounds,
  spanMs,
  stageSpans,
  taskTiming,
} from "@/lib/time";
import { projectCtx } from "./access";
import { NotFoundError } from "./errors";

/**
 * Time on page, rebuilt from the audit log (stage moves, assignments) and task start/finish
 * stamps. Calendar time only — never hours worked — and nothing here is typed in by people.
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

export type TaskTime = {
  id: string;
  title: string;
  timing: TaskTiming;
  startedAt: Date | null;
  completedAt: Date | null;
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

export type PersonTaskTime = {
  personId: string;
  name: string;
  tasksTimed: number;
  avgTaskMs: number | null;
  tasksRunning: number;
};

/** Project-wide view for PMs: time per page and per person. */
export async function getProjectTime(ctx: Ctx, projectId: string, now = new Date()) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "project:manage");

  const rows = await db
    .select({ id: page.id })
    .from(page)
    .where(and(eq(page.organizationId, ctx.organizationId), eq(page.projectId, projectId)))
    .orderBy(asc(page.key));
  const { timelines, tasks } = await loadTimelines(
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

  const byStarter = new Map<string, { name: string; durations: number[]; running: number }>();
  let doneWithoutStart = 0;
  for (const task of tasks) {
    if (task.timing.state === "finished_unknown_start") doneWithoutStart += 1;
    if (!task.startedById) continue;
    const row = byStarter.get(task.startedById) ?? {
      name: task.startedByName ?? "Unknown person",
      durations: [],
      running: 0,
    };
    if (task.timing.state === "finished") row.durations.push(task.timing.ms);
    if (task.timing.state === "running") row.running += 1;
    byStarter.set(task.startedById, row);
  }
  const taskPeople: PersonTaskTime[] = [...byStarter.entries()]
    .map(([personId, r]) => ({
      personId,
      name: r.name,
      tasksTimed: r.durations.length,
      avgTaskMs: average(r.durations),
      tasksRunning: r.running,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { pages: timelines, people, taskPeople, doneWithoutStart };
}

async function loadTimelines(ctx: Ctx, projectId: string, pageIds: string[], now: Date) {
  if (pageIds.length === 0) return { timelines: [], tasks: [] };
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
        createdAt: workItem.createdAt,
      })
      .from(workItem)
      .where(and(eq(workItem.organizationId, org), inArray(workItem.pageId, pageIds)))
      .orderBy(asc(workItem.createdAt)),
  ]);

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
  const names = new Map<string, string>();
  if (personIds.size > 0) {
    const rows = await db
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(inArray(user.id, [...personIds]));
    for (const u of rows) names.set(u.id, u.name);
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

  const tasks = items
    .filter((i) => !i.excluded)
    .map((i) => ({
      id: i.id,
      pageId: i.pageId,
      title: i.title,
      timing: taskTiming(i),
      startedAt: i.startedAt,
      completedAt: i.completedAt,
      startedById: i.startedById,
      startedByName: i.startedById ? (names.get(i.startedById) ?? null) : null,
    }));

  return { timelines, tasks };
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
