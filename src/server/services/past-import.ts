import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { type Ctx, assertCan } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { importedTime, member, page, project, user } from "@/server/db/schema";
import type { ProjectCategory, ProjectStatus, Stage } from "@/server/db/schema/enums";
import {
  type PastRow,
  parseCategory,
  parseDay,
  parseHours,
  parseProjectStatus,
  parseStage,
} from "@/lib/past-import";
import type { ImportedTimeRow } from "@/lib/time-report";
import { recordAudit } from "./audit";
import { ValidationError } from "./errors";

export const IMPORT_SOURCES = ["csv", "json", "manual", "proofhub"] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];
export const MAX_IMPORT_ROWS = 5000;

const ROLE_HOURS = [
  { role: "designer", person: "designer", hours: "designHours" },
  { role: "developer", person: "developer", hours: "devHours" },
  { role: "qa", person: "qa", hours: "qaHours" },
  { role: "other", person: null, hours: "otherHours" },
] as const;

type CleanPage = {
  row: number;
  name: string;
  url: string | null;
  stage: Stage;
  startedOn: string | null;
  finishedOn: string | null;
  people: { designer: string | null; developer: string | null; qa: string | null };
  hours: { role: string; minutes: number; person: string | null }[];
  notes: string | null;
};

type CleanProject = {
  key: string;
  name: string;
  client: string | null;
  category: ProjectCategory;
  status: ProjectStatus;
  start: string | null;
  finish: string | null;
  pages: CleanPage[];
};

export type ImportPreview = {
  projects: {
    name: string;
    existing: boolean;
    status: string;
    newPages: number;
    skippedPages: string[];
    minutes: number;
  }[];
  pages: number;
  minutes: number;
  /** Names or emails in the file that match nobody in the organization. */
  unmatchedPeople: string[];
  problems: { row: number; message: string }[];
};

const normal = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function clean(rows: PastRow[]) {
  const problems: { row: number; message: string }[] = [];
  const projects = new Map<string, CleanProject>();
  rows.forEach((r, i) => {
    const row = i + 2; // spreadsheet row number, after the header
    const bad = (message: string) => problems.push({ row, message });
    const name = r.project.trim().slice(0, 200);
    const category = parseCategory(r.category);
    const status = parseProjectStatus(r.status);
    if (!category) bad(`Category "${r.category}" isn't Website, Landing page or Daily changes`);
    if (!status) bad(`Status "${r.status}" isn't Completed, Active, On hold or Archived`);
    const start = parseDay(r.projectStart);
    const finish = parseDay(r.projectFinish);
    if (r.projectStart && !start) bad(`Can't read the project start date "${r.projectStart}"`);
    if (r.projectFinish && !finish) bad(`Can't read the project finish date "${r.projectFinish}"`);
    if (start && finish && finish < start) bad("Project finishes before it starts");

    const key = normal(name);
    let p = projects.get(key);
    if (!p) {
      p = {
        key,
        name,
        client: r.client?.trim().slice(0, 200) || null,
        category: (category ?? "website") as ProjectCategory,
        status: (status ?? "completed") as ProjectStatus,
        start,
        finish,
        pages: [],
      };
      projects.set(key, p);
    } else {
      p.client ??= r.client?.trim() || null;
      p.start ??= start;
      p.finish ??= finish;
    }

    const hours = ROLE_HOURS.flatMap((h) => {
      const raw = r[h.hours];
      if (!raw) return [];
      const minutes = parseHours(raw);
      if (minutes === null || minutes < 0 || minutes > 100_000) {
        bad(`Can't read "${raw}" as hours`);
        return [];
      }
      return minutes > 0
        ? [{ role: h.role, minutes, person: h.person ? r[h.person]?.trim() || null : null }]
        : [];
    });

    if (!r.page?.trim()) {
      if (hours.length > 0) bad("Hours need a page on the same row");
      return;
    }
    const stage = parseStage(r.stage);
    if (!stage) bad(`Stage "${r.stage}" isn't Design, Development, QA, Review or Done`);
    const pStart = parseDay(r.pageStart);
    const pFinish = parseDay(r.pageFinish);
    if (r.pageStart && !pStart) bad(`Can't read the page start date "${r.pageStart}"`);
    if (r.pageFinish && !pFinish) bad(`Can't read the page finish date "${r.pageFinish}"`);
    if (pStart && pFinish && pFinish < pStart) bad("Page finishes before it starts");
    p.pages.push({
      row,
      name: r.page.trim().slice(0, 200),
      url: r.url?.trim().slice(0, 2000) || null,
      stage: (stage ?? "done") as Stage,
      startedOn: pStart,
      finishedOn: pFinish,
      people: {
        designer: r.designer?.trim() || null,
        developer: r.developer?.trim() || null,
        qa: r.qa?.trim() || null,
      },
      hours,
      notes: r.notes?.trim().slice(0, 2000) || null,
    });
  });
  return { projects: [...projects.values()], problems };
}

/** Email or exact (unique) name → the org member's user id. */
async function peopleIndex(ctx: Ctx) {
  const rows = await db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, ctx.organizationId));
  const byEmail = new Map(rows.map((r) => [r.email.toLowerCase(), r.id]));
  const byName = new Map<string, string | null>();
  for (const r of rows) {
    const k = normal(r.name);
    byName.set(k, byName.has(k) ? null : r.id); // null = two people share the name
  }
  return (who: string | null) => {
    if (!who) return null;
    const k = who.trim().toLowerCase();
    return byEmail.get(k) ?? byName.get(normal(who)) ?? null;
  };
}

/**
 * Brings past projects in from records. With `dryRun` nothing is written: the caller gets the
 * preview (what would be created, unknown people, problems). A real run refuses any problem.
 * Rows whose project name matches an existing project add pages to it; pages already there
 * (same name) are skipped. Imported pages keep their stage as history, not as passed gates.
 */
export async function importPastProjects(
  ctx: Ctx,
  rows: PastRow[],
  source: ImportSource,
  opts: { dryRun: boolean },
): Promise<ImportPreview> {
  assertCan(ctx, "project:manage");
  if (rows.length === 0) throw new ValidationError("Nothing to import");
  if (rows.length > MAX_IMPORT_ROWS)
    throw new ValidationError(`Import at most ${MAX_IMPORT_ROWS} rows at a time`);

  const { projects, problems } = clean(rows);
  const personId = await peopleIndex(ctx);
  const existing = await db
    .select({ id: project.id, name: project.name })
    .from(project)
    .where(eq(project.organizationId, ctx.organizationId));
  const existingByName = new Map(existing.map((p) => [normal(p.name), p.id]));
  const existingPages = existing.length
    ? await db
        .select({ projectId: page.projectId, name: page.name })
        .from(page)
        .where(
          and(
            eq(page.organizationId, ctx.organizationId),
            inArray(
              page.projectId,
              projects.flatMap((p) => existingByName.get(p.key) ?? []),
            ),
          ),
        )
    : [];
  const pagesIn = new Set(existingPages.map((p) => `${p.projectId}\u0000${normal(p.name)}`));

  const unmatched = new Set<string>();
  const plan = projects.map((p) => {
    const projectId = existingByName.get(p.key) ?? null;
    const seen = new Set<string>();
    const fresh: CleanPage[] = [];
    const skipped: string[] = [];
    for (const pg of p.pages) {
      const k = normal(pg.name);
      if (seen.has(k) || (projectId && pagesIn.has(`${projectId}\u0000${k}`))) {
        skipped.push(pg.name);
        continue;
      }
      seen.add(k);
      fresh.push(pg);
      for (const who of [...Object.values(pg.people), ...pg.hours.map((h) => h.person)])
        if (who && !personId(who)) unmatched.add(who);
    }
    return { p, projectId, fresh, skipped };
  });

  const preview: ImportPreview = {
    projects: plan.map(({ p, projectId, fresh, skipped }) => ({
      name: p.name,
      existing: projectId !== null,
      status: p.status,
      newPages: fresh.length,
      skippedPages: skipped,
      minutes: fresh.reduce((n, pg) => n + pg.hours.reduce((m, h) => m + h.minutes, 0), 0),
    })),
    pages: plan.reduce((n, x) => n + x.fresh.length, 0),
    minutes: 0,
    unmatchedPeople: [...unmatched].sort(),
    problems,
  };
  preview.minutes = preview.projects.reduce((n, p) => n + p.minutes, 0);
  if (opts.dryRun) return preview;
  if (problems.length > 0)
    throw new ValidationError("Fix the rows with problems first, then import again");

  const now = new Date();
  await db.transaction(async (tx) => {
    for (const { p, projectId: found, fresh } of plan) {
      let projectId = found;
      if (!projectId) {
        const [row] = await tx
          .insert(project)
          .values({
            organizationId: ctx.organizationId,
            name: p.name,
            clientName: p.client,
            category: p.category,
            status: p.status,
            startDate: p.start,
            finishedOn: p.finish,
            ownerId: ctx.userId,
            importSource: source,
            // Past work was agreed long ago: don't hold its pages at the intake gate.
            baselineApprovedAt: now,
            baselineApprovedById: ctx.userId,
            baselineNote: `Imported from past records (${source})`,
          })
          .returning({ id: project.id });
        if (!row) throw new Error("Insert failed");
        projectId = row.id;
        await recordAudit(tx, ctx, {
          entity: "project",
          entityId: projectId,
          action: "project.import",
          projectId,
          after: { name: p.name, status: p.status, source, pages: fresh.length },
        });
      }
      if (fresh.length === 0) continue;

      const [counter] = await tx
        .update(project)
        .set({ nextPageNumber: sql`${project.nextPageNumber} + ${fresh.length}`, updatedAt: now })
        .where(and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)))
        .returning({ next: project.nextPageNumber, prefix: project.pageKeyPrefix });
      if (!counter) throw new Error("Project vanished");
      const first = counter.next - fresh.length;

      const inserted = await tx
        .insert(page)
        .values(
          fresh.map((pg, i) => ({
            organizationId: ctx.organizationId,
            projectId: projectId as string,
            key: `${counter.prefix}-${String(first + i).padStart(3, "0")}`,
            name: pg.name,
            path: pg.url,
            stage: pg.stage,
            designStatus: pg.stage === "design" ? ("in_progress" as const) : ("approved" as const),
            designerId: personId(pg.people.designer),
            developerId: personId(pg.people.developer),
            qaId: personId(pg.people.qa),
            importedAt: now,
            startedOn: pg.startedOn,
            finishedOn: pg.finishedOn,
            acceptanceCriteria: pg.notes,
          })),
        )
        .returning({ id: page.id, key: page.key, name: page.name });

      const time = inserted.flatMap((r, i) => {
        const pg = fresh[i];
        if (!pg) return [];
        return pg.hours.map((h) => ({
          organizationId: ctx.organizationId,
          projectId: projectId as string,
          pageId: r.id,
          userId: personId(h.person),
          personName: h.person,
          role: h.role,
          minutes: h.minutes,
          startedOn: pg.startedOn,
          finishedOn: pg.finishedOn,
          source,
          createdById: ctx.userId,
        }));
      });
      if (time.length > 0) await tx.insert(importedTime).values(time);

      for (const r of inserted)
        await recordAudit(tx, ctx, {
          entity: "page",
          entityId: r.id,
          action: "page.import",
          projectId,
          pageId: r.id,
          after: { key: r.key, name: r.name, source },
        });
    }
  });
  return preview;
}

/** Hours from past records on a project, per page and person — for the time page. */
export async function listImportedTime(ctx: Ctx, projectId: string) {
  return db
    .select({
      pageKey: page.key,
      pageName: page.name,
      person: sql<string>`coalesce(${user.name}, ${importedTime.personName}, '—')`,
      role: importedTime.role,
      minutes: importedTime.minutes,
      startedOn: importedTime.startedOn,
      finishedOn: importedTime.finishedOn,
      source: importedTime.source,
    })
    .from(importedTime)
    .leftJoin(page, eq(page.id, importedTime.pageId))
    .leftJoin(user, eq(user.id, importedTime.userId))
    .where(
      and(
        eq(importedTime.organizationId, ctx.organizationId),
        eq(importedTime.projectId, projectId),
      ),
    )
    .orderBy(page.key);
}

/** Everyone in the organization, for the "type it in" person pickers. */
export async function listOrgPeople(ctx: Ctx) {
  assertCan(ctx, "project:manage");
  return db
    .select({ name: user.name, email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, ctx.organizationId))
    .orderBy(user.name);
}

/**
 * Imported hours for exports, in the given projects (already permission-checked by the caller).
 * With a date range, only records whose finish (or start) day falls inside it; undated records
 * appear only in all-time exports.
 */
export async function listImportedTimeRows(
  ctx: Ctx,
  projectIds: string[],
  range: { from?: Date | null; to?: Date | null } = {},
): Promise<ImportedTimeRow[]> {
  if (projectIds.length === 0) return [];
  const day = sql`(coalesce(${importedTime.finishedOn}, ${importedTime.startedOn})::timestamp at time zone 'UTC')`;
  const rows = await db
    .select({
      project: project.name,
      pageKey: page.key,
      pageName: page.name,
      pageStage: page.stage,
      userName: user.name,
      userEmail: user.email,
      personName: importedTime.personName,
      role: importedTime.role,
      minutes: importedTime.minutes,
      startedOn: importedTime.startedOn,
      finishedOn: importedTime.finishedOn,
      source: importedTime.source,
    })
    .from(importedTime)
    .innerJoin(project, eq(project.id, importedTime.projectId))
    .leftJoin(page, eq(page.id, importedTime.pageId))
    .leftJoin(user, eq(user.id, importedTime.userId))
    .where(
      and(
        eq(importedTime.organizationId, ctx.organizationId),
        eq(project.organizationId, ctx.organizationId),
        inArray(importedTime.projectId, projectIds),
        range.from ? sql`${day} >= ${range.from.toISOString()}::timestamptz` : undefined,
        range.to ? sql`${day} < ${range.to.toISOString()}::timestamptz` : undefined,
      ),
    )
    .orderBy(project.name, page.key);
  return rows.map((r) => ({
    project: r.project,
    pageKey: r.pageKey,
    pageName: r.pageName,
    pageStage: r.pageStage,
    person: r.userName ?? r.personName ?? "Unknown",
    personEmail: r.userEmail ?? (r.personName?.includes("@") ? r.personName : null),
    role: r.role,
    minutes: r.minutes,
    startedOn: r.startedOn,
    finishedOn: r.finishedOn,
    source: r.source,
  }));
}
