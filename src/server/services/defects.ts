import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Ctx, ForbiddenError, assertCan, can, isInternal } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  artifact,
  artifactVersion,
  auditEvent,
  defect,
  defectAttachment,
  page,
  user,
  workItemSession,
} from "@/server/db/schema";
import { activeMs } from "@/lib/time";
import type { DefectSeverity, DefectStatus } from "@/server/db/schema/enums";
import {
  DEFECT_STATUS_LABEL,
  canMoveDefect,
  defectNeedsReason,
  defectTransitionCaps,
  formatDefectKey,
} from "@/lib/defects";
import {
  MAX_ATTACHMENTS_PER_UPLOAD,
  MAX_ATTACHMENT_BYTES,
  cleanFileName,
  sniffAttachmentType,
} from "@/lib/uploads";
import { readStoredFile, saveFile } from "@/server/storage";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { notify } from "./notifications";
import { closeOpenSessions } from "./timers";
import { assertProjectPerson } from "./projects";

export type NewDefect = {
  title: string;
  severity: DefectSeverity;
  steps?: string | null;
  expected?: string | null;
  actual?: string | null;
  environment?: string | null;
  section?: string | null;
  assigneeId?: string | null;
};

async function loadPage(ctx: Ctx, pageId: string) {
  const p = await db.query.page.findFirst({
    columns: { id: true, projectId: true, key: true, name: true },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  return { page: p, scoped: await projectCtx(ctx, p.projectId) };
}

async function loadDefect(ctx: Ctx, defectId: string) {
  const d = await db.query.defect.findFirst({
    where: and(eq(defect.id, defectId), eq(defect.organizationId, ctx.organizationId)),
  });
  if (!d) throw new NotFoundError("Bug");
  const p = await loadPage(ctx, d.pageId);
  return { defect: d, ...p };
}

const bugHref = (projectId: string, key: string) =>
  `/projects/${projectId}/bugs?show=all&bug=${key}`;

/** QA (and devs) log bugs against a page; the bug is pinned to the staging version tested. */
export async function reportDefect(ctx: Ctx, pageId: string, input: NewDefect) {
  const { page: p, scoped } = await loadPage(ctx, pageId);
  assertCan(scoped, "defect:write");
  if (input.assigneeId) await assertProjectPerson(ctx, p.projectId, input.assigneeId);

  return db.transaction(async (tx) => {
    // Serialise key allocation per organization so concurrent reports never collide.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`defect:${ctx.organizationId}`}))`,
    );
    const [{ max } = { max: 0 }] = await tx
      .select({
        max: sql<number>`coalesce(max(nullif(regexp_replace(${defect.key}, '\\D', '', 'g'), '')::int), 0)`,
      })
      .from(defect)
      .where(eq(defect.organizationId, ctx.organizationId));

    const build = await tx
      .select({ versionId: artifact.currentVersionId })
      .from(artifact)
      .where(
        and(
          eq(artifact.organizationId, ctx.organizationId),
          eq(artifact.pageId, pageId),
          eq(artifact.kind, "build"),
        ),
      )
      .limit(1);

    const [row] = await tx
      .insert(defect)
      .values({
        organizationId: ctx.organizationId,
        pageId,
        key: formatDefectKey(Number(max) + 1),
        title: input.title,
        severity: input.severity,
        steps: input.steps || null,
        expected: input.expected || null,
        actual: input.actual || null,
        environment: input.environment || null,
        section: input.section || null,
        artifactVersionId: build[0]?.versionId ?? null,
        assigneeId: input.assigneeId ?? null,
        reportedById: ctx.userId,
      })
      .returning();
    if (!row) throw new Error("Insert failed");
    await recordAudit(tx, scoped, {
      entity: "defect",
      entityId: row.id,
      action: "defect.report",
      projectId: p.projectId,
      pageId,
      after: {
        key: row.key,
        title: row.title,
        severity: row.severity,
        section: row.section,
        assigneeId: row.assigneeId,
      },
    });
    await notify(tx, ctx, [row.assigneeId], {
      kind: "bug.assigned",
      title: `${row.key} assigned to you: ${row.title}`,
      body: `${row.severity} bug on ${p.key} ${p.name}${row.section ? ` · ${row.section}` : ""}`,
      href: bugHref(p.projectId, row.key),
      startTarget: { kind: "bug", defectId: row.id },
    });
    return row;
  });
}

export async function updateDefectStatus(
  ctx: Ctx,
  defectId: string,
  to: DefectStatus,
  reason?: string,
) {
  const { defect: d, page: p, scoped } = await loadDefect(ctx, defectId);
  for (const cap of defectTransitionCaps(to, d.severity)) assertCan(scoped, cap);
  if (!canMoveDefect(d.status, to))
    throw new ValidationError(`A bug can't go from ${d.status} to ${to}`);
  const why = reason?.trim() || null;
  if (defectNeedsReason(to) && !why) throw new ValidationError("Give a reason");

  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ status: defect.status })
      .from(defect)
      .where(and(eq(defect.id, d.id), eq(defect.organizationId, ctx.organizationId)))
      .for("update");
    if (locked?.status !== d.status)
      throw new ValidationError("This bug was just changed by someone else — refresh");
    await tx.update(defect).set({ status: to, updatedAt: new Date() }).where(eq(defect.id, d.id));
    // Fixed / closed / won't fix: the work on it is over, running bug timers stop.
    if (to === "fixed" || to === "closed" || to === "wont_fix")
      await closeOpenSessions(tx, ctx, { defectId: d.id }, "done", new Date());
    await recordAudit(tx, scoped, {
      entity: "defect",
      entityId: d.id,
      action: "defect.status",
      projectId: p.projectId,
      pageId: p.id,
      before: { status: d.status },
      after: { status: to },
      reason: why,
    });
    // Both sides of the bug hear about every move: the reporter (QA) and the assignee (dev).
    // Fixed hands the bug to QA to verify, reopened hands it back to the developer: offer a timer.
    const handover =
      to === "fixed" || to === "retest" ? d.reportedById : to === "reopened" ? d.assigneeId : null;
    await notify(
      tx,
      ctx,
      [d.reportedById, d.assigneeId].filter((u) => u !== handover),
      {
        kind: `bug.${to}`,
        title: `${d.key} is now ${DEFECT_STATUS_LABEL[to]}`,
        body: why ? `${d.title} — ${why}` : d.title,
        href: bugHref(p.projectId, d.key),
      },
    );
    await notify(tx, ctx, [handover], {
      kind: `bug.${to}`,
      title: `${d.key} is now ${DEFECT_STATUS_LABEL[to]} — over to you`,
      body: why ? `${d.title} — ${why}` : d.title,
      href: bugHref(p.projectId, d.key),
      startTarget: { kind: "bug", defectId: d.id },
    });
  });
}

export async function assignDefect(ctx: Ctx, defectId: string, assigneeId: string | null) {
  const { defect: d, page: p, scoped } = await loadDefect(ctx, defectId);
  if (!can(scoped, "defect:triage") && !can(scoped, "project:manage"))
    throw new ForbiddenError("defect:triage");
  if (assigneeId) await assertProjectPerson(ctx, p.projectId, assigneeId);
  if (d.assigneeId === assigneeId) return;

  await db.transaction(async (tx) => {
    await tx.update(defect).set({ assigneeId, updatedAt: new Date() }).where(eq(defect.id, d.id));
    if (d.assigneeId)
      await closeOpenSessions(tx, ctx, { defectId: d.id }, "reassign", new Date(), {
        onlyUserId: d.assigneeId,
      });
    await recordAudit(tx, scoped, {
      entity: "defect",
      entityId: d.id,
      action: "defect.assign",
      projectId: p.projectId,
      pageId: p.id,
      before: { assigneeId: d.assigneeId },
      after: { assigneeId },
    });
    await notify(tx, ctx, [assigneeId], {
      kind: "bug.assigned",
      title: `${d.key} assigned to you: ${d.title}`,
      body: `${d.severity} bug on ${p.key} ${p.name}`,
      href: bugHref(p.projectId, d.key),
      startTarget: { kind: "bug", defectId: d.id },
    });
  });
}

const assignee = alias(user, "assignee");
const reporter = alias(user, "reporter");

/** The bug sheet. Internal team only — clients never see raw bug reports. */
export async function listDefects(ctx: Ctx, projectId: string) {
  const scoped = await projectCtx(ctx, projectId);
  if (!isInternal(scoped))
    throw new ForbiddenError("comment:internal", "The bug sheet is internal");

  const rows = await db
    .select({
      id: defect.id,
      key: defect.key,
      title: defect.title,
      severity: defect.severity,
      status: defect.status,
      steps: defect.steps,
      expected: defect.expected,
      actual: defect.actual,
      environment: defect.environment,
      section: defect.section,
      createdAt: defect.createdAt,
      updatedAt: defect.updatedAt,
      pageId: page.id,
      pageKey: page.key,
      pageName: page.name,
      buildUrl: artifactVersion.url,
      buildVersion: artifactVersion.version,
      assigneeId: defect.assigneeId,
      assigneeName: assignee.name,
      reportedById: defect.reportedById,
      reporterName: reporter.name,
    })
    .from(defect)
    .innerJoin(page, and(eq(page.id, defect.pageId), eq(page.organizationId, ctx.organizationId)))
    .leftJoin(artifactVersion, eq(artifactVersion.id, defect.artifactVersionId))
    .leftJoin(assignee, eq(assignee.id, defect.assigneeId))
    .leftJoin(reporter, eq(reporter.id, defect.reportedById))
    .where(and(eq(defect.organizationId, ctx.organizationId), eq(page.projectId, projectId)))
    .orderBy(desc(defect.createdAt));

  const files = rows.length
    ? await db
        .select({
          id: defectAttachment.id,
          defectId: defectAttachment.defectId,
          fileName: defectAttachment.fileName,
          contentType: defectAttachment.contentType,
          size: defectAttachment.size,
        })
        .from(defectAttachment)
        .where(
          and(
            eq(defectAttachment.organizationId, ctx.organizationId),
            inArray(
              defectAttachment.defectId,
              rows.map((r) => r.id),
            ),
          ),
        )
        .orderBy(asc(defectAttachment.createdAt))
    : [];

  // Bug-fix / retest timers: total clocked per bug and whether the viewer's timer runs on it.
  const sessions = rows.length
    ? await db
        .select({
          defectId: workItemSession.defectId,
          userId: workItemSession.userId,
          startedAt: workItemSession.startedAt,
          endedAt: workItemSession.endedAt,
        })
        .from(workItemSession)
        .where(
          and(
            eq(workItemSession.organizationId, ctx.organizationId),
            inArray(
              workItemSession.defectId,
              rows.map((r) => r.id),
            ),
          ),
        )
    : [];
  const now = new Date();
  const triage = can(scoped, "defect:triage");
  const timerFor = (r: (typeof rows)[number]) => {
    const mine = sessions.filter((x) => x.defectId === r.id);
    return {
      clockedMs: activeMs(mine, now),
      running: mine.some((x) => x.userId === ctx.userId && x.endedAt === null),
      canTime:
        (r.assigneeId === ctx.userId || triage) && !["closed", "wont_fix"].includes(r.status),
    };
  };

  return {
    rows: rows.map((r) => ({
      ...r,
      attachments: files.filter((f) => f.defectId === r.id),
      timer: timerFor(r),
    })),
    can: {
      report: can(scoped, "defect:write"),
      work: can(scoped, "defect:write"),
      triage: can(scoped, "defect:triage"),
      assign: can(scoped, "defect:triage") || can(scoped, "project:manage"),
      waiveBlocking: can(scoped, "exception:approve"),
      history: can(scoped, "audit:read"),
    },
  };
}

export type DefectSheet = Awaited<ReturnType<typeof listDefects>>;
export type DefectRow = DefectSheet["rows"][number];

/** Attach screenshots/PDFs to a bug. Type is decided by file content; anything else is refused. */
export async function addDefectAttachments(ctx: Ctx, defectId: string, files: File[]) {
  const { defect: d, page: p, scoped } = await loadDefect(ctx, defectId);
  assertCan(scoped, "defect:write");
  if (files.length === 0) return [];
  if (files.length > MAX_ATTACHMENTS_PER_UPLOAD)
    throw new ValidationError(`Attach at most ${MAX_ATTACHMENTS_PER_UPLOAD} files at a time`);

  const prepared = [];
  for (const f of files) {
    if (f.size === 0) throw new ValidationError(`${cleanFileName(f.name)} is empty`);
    if (f.size > MAX_ATTACHMENT_BYTES)
      throw new ValidationError(`${cleanFileName(f.name)} is larger than 10 MB`);
    const bytes = new Uint8Array(await f.arrayBuffer());
    const type = sniffAttachmentType(bytes);
    if (!type)
      throw new ValidationError(`${cleanFileName(f.name)} isn't a PNG, JPG, WebP, GIF or PDF`);
    prepared.push({ bytes, type, name: cleanFileName(f.name) });
  }

  // Write bytes first; a DB failure leaves an orphan file, never a row pointing at nothing.
  const stored: ((typeof prepared)[number] & { path: string })[] = [];
  for (const f of prepared)
    stored.push({ ...f, path: await saveFile(ctx.organizationId, f.bytes) });

  return db.transaction(async (tx) => {
    const rows = await tx
      .insert(defectAttachment)
      .values(
        stored.map((f) => ({
          organizationId: ctx.organizationId,
          defectId: d.id,
          fileName: f.name,
          contentType: f.type,
          size: f.bytes.byteLength,
          storagePath: f.path,
          uploadedById: ctx.userId,
        })),
      )
      .returning({ id: defectAttachment.id, fileName: defectAttachment.fileName });
    await recordAudit(tx, scoped, {
      entity: "defect",
      entityId: d.id,
      action: "defect.attachment",
      projectId: p.projectId,
      pageId: p.id,
      after: { files: rows.map((r) => r.fileName) },
    });
    return rows;
  });
}

/** Internal team only; the caller streams the bytes back with safe headers. */
export async function readDefectAttachment(ctx: Ctx, attachmentId: string) {
  const a = await db.query.defectAttachment.findFirst({
    where: and(
      eq(defectAttachment.id, attachmentId),
      eq(defectAttachment.organizationId, ctx.organizationId),
    ),
  });
  if (!a) throw new NotFoundError("Attachment");
  const { scoped } = await loadDefect(ctx, a.defectId);
  if (!isInternal(scoped))
    throw new ForbiddenError("comment:internal", "Bug attachments are internal");
  return {
    fileName: a.fileName,
    contentType: a.contentType,
    bytes: await readStoredFile(a.storagePath),
  };
}

const actor = alias(user, "actor");

/** Who did what to one bug, oldest first — straight from the audit log. */
export async function getDefectHistory(ctx: Ctx, defectId: string) {
  const { defect: d, scoped } = await loadDefect(ctx, defectId);
  assertCan(scoped, "audit:read");
  return db
    .select({
      id: auditEvent.id,
      action: auditEvent.action,
      before: auditEvent.before,
      after: auditEvent.after,
      reason: auditEvent.reason,
      createdAt: auditEvent.createdAt,
      actorName: actor.name,
    })
    .from(auditEvent)
    .leftJoin(actor, eq(actor.id, auditEvent.actorId))
    .where(
      and(
        eq(auditEvent.organizationId, ctx.organizationId),
        eq(auditEvent.entity, "defect"),
        eq(auditEvent.entityId, d.id),
      ),
    )
    .orderBy(asc(auditEvent.createdAt));
}

export type DefectHistory = Awaited<ReturnType<typeof getDefectHistory>>;

/** Raw inputs for the QA / developer reliability report (computed in lib/bug-report). */
export async function getBugReportData(ctx: Ctx, projectId: string) {
  const scoped = await projectCtx(ctx, projectId);
  if (!isInternal(scoped))
    throw new ForbiddenError("comment:internal", "The bug report is internal");

  const bugs = await db
    .select({
      id: defect.id,
      severity: defect.severity,
      status: defect.status,
      assigneeId: defect.assigneeId,
      reportedById: defect.reportedById,
      createdAt: defect.createdAt,
    })
    .from(defect)
    .innerJoin(page, and(eq(page.id, defect.pageId), eq(page.organizationId, ctx.organizationId)))
    .where(and(eq(defect.organizationId, ctx.organizationId), eq(page.projectId, projectId)));

  const events = bugs.length
    ? await db
        .select({
          defectId: auditEvent.entityId,
          action: auditEvent.action,
          actorId: auditEvent.actorId,
          before: auditEvent.before,
          after: auditEvent.after,
          createdAt: auditEvent.createdAt,
        })
        .from(auditEvent)
        .where(
          and(
            eq(auditEvent.organizationId, ctx.organizationId),
            eq(auditEvent.entity, "defect"),
            inArray(auditEvent.action, ["defect.status", "defect.assign"]),
            inArray(
              auditEvent.entityId,
              bugs.map((b) => b.id),
            ),
          ),
        )
        .orderBy(asc(auditEvent.createdAt))
    : [];

  return { bugs, events };
}
