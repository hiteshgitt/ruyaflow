import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { needsDocumentDate } from "@/lib/documents";
import {
  MAX_ATTACHMENTS_PER_UPLOAD,
  MAX_DOCUMENT_BYTES,
  type DocumentType,
  cleanFileName,
  sniffDocumentType,
} from "@/lib/uploads";
import { type Ctx, ForbiddenError, assertCan, isInternal } from "@/server/auth/permissions";
import { type Tx, db } from "@/server/db";
import { projectDocument, user } from "@/server/db/schema";
import type { DocumentCategory } from "@/server/db/schema/enums";
import { readStoredFile, saveFile } from "@/server/storage";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";

export type DocumentMeta = {
  category: DocumentCategory;
  /** ISO date (YYYY-MM-DD). Required for minutes of meeting. */
  documentDate?: string | null;
  note?: string | null;
};

const MAX_NOTE = 300;

function cleanMeta(meta: DocumentMeta) {
  const documentDate = meta.documentDate?.trim() || null;
  if (documentDate && !/^\d{4}-\d{2}-\d{2}$/.test(documentDate))
    throw new ValidationError("Enter the date as YYYY-MM-DD");
  if (needsDocumentDate(meta.category) && !documentDate)
    throw new ValidationError("Add the meeting date for minutes of meeting");
  const note = meta.note?.trim() || null;
  if (note && note.length > MAX_NOTE)
    throw new ValidationError(`Keep the note under ${MAX_NOTE} characters`);
  return { category: meta.category, documentDate, note };
}

async function prepareFile(f: File) {
  const name = cleanFileName(f.name);
  if (f.size === 0) throw new ValidationError(`${name} is empty`);
  if (f.size > MAX_DOCUMENT_BYTES) throw new ValidationError(`${name} is larger than 10 MB`);
  const bytes = new Uint8Array(await f.arrayBuffer());
  const type: DocumentType | null = sniffDocumentType(bytes, name);
  if (!type)
    throw new ValidationError(`${name} isn't a PDF, image, Word, Excel or PowerPoint file`);
  return { bytes, type, name };
}

/** A live (not deleted) document in the caller's org, with the caller's project-scoped ctx. */
async function liveDocument(ctx: Ctx, documentId: string) {
  const d = await db.query.projectDocument.findFirst({
    where: and(
      eq(projectDocument.id, documentId),
      eq(projectDocument.organizationId, ctx.organizationId),
      isNull(projectDocument.deletedAt),
    ),
  });
  if (!d) throw new NotFoundError("Document");
  const scoped = await projectCtx(ctx, d.projectId);
  if (!isInternal(scoped))
    throw new ForbiddenError("comment:internal", "Project documents are internal");
  return { d, scoped };
}

/**
 * PRD, scope of work, minutes, sitemaps and briefs uploaded by the BA or PM. Internal team only.
 * Every file in one upload gets the same category/date/note and starts its own series.
 */
export async function addProjectDocuments(
  ctx: Ctx,
  projectId: string,
  files: File[],
  meta: DocumentMeta,
) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "document:write");
  const m = cleanMeta(meta);
  if (files.length === 0) throw new ValidationError("Choose at least one file");
  if (files.length > MAX_ATTACHMENTS_PER_UPLOAD)
    throw new ValidationError(`Upload at most ${MAX_ATTACHMENTS_PER_UPLOAD} files at a time`);

  const prepared = [];
  for (const f of files) prepared.push(await prepareFile(f));

  // Write bytes first; a DB failure leaves an orphan file, never a row pointing at nothing.
  const stored: ((typeof prepared)[number] & { path: string; id: string })[] = [];
  for (const f of prepared)
    stored.push({
      ...f,
      id: crypto.randomUUID(),
      path: await saveFile(ctx.organizationId, f.bytes),
    });

  return db.transaction(async (tx) => {
    const rows = await tx
      .insert(projectDocument)
      .values(
        stored.map((f) => ({
          id: f.id,
          seriesId: f.id,
          organizationId: ctx.organizationId,
          projectId,
          ...m,
          fileName: f.name,
          contentType: f.type,
          size: f.bytes.byteLength,
          storagePath: f.path,
          uploadedById: ctx.userId,
        })),
      )
      .returning({ id: projectDocument.id, fileName: projectDocument.fileName });
    await recordAudit(tx, scoped, {
      entity: "project",
      entityId: projectId,
      action: "project.document",
      projectId,
      after: { files: rows.map((r) => r.fileName), ...m },
    });
    return rows;
  });
}

/** Upload a revised file for a document; the previous current version is kept as history. */
export async function addDocumentVersion(
  ctx: Ctx,
  documentId: string,
  file: File,
  note?: string | null,
) {
  const { d, scoped } = await liveDocument(ctx, documentId);
  assertCan(scoped, "document:write");
  const m = cleanMeta({ category: d.category, documentDate: d.documentDate, note });
  const f = await prepareFile(file);
  const path = await saveFile(ctx.organizationId, f.bytes);

  return db.transaction(async (tx) => {
    const series = await tx
      .select({ id: projectDocument.id, version: projectDocument.version })
      .from(projectDocument)
      .where(
        and(
          eq(projectDocument.organizationId, ctx.organizationId),
          eq(projectDocument.seriesId, d.seriesId),
        ),
      )
      .for("update");
    const version = Math.max(...series.map((r) => r.version)) + 1;
    await tx
      .update(projectDocument)
      .set({ supersededAt: new Date() })
      .where(
        and(
          eq(projectDocument.organizationId, ctx.organizationId),
          eq(projectDocument.seriesId, d.seriesId),
          isNull(projectDocument.supersededAt),
        ),
      );
    const [row] = await tx
      .insert(projectDocument)
      .values({
        organizationId: ctx.organizationId,
        projectId: d.projectId,
        seriesId: d.seriesId,
        version,
        ...m,
        fileName: f.name,
        contentType: f.type,
        size: f.bytes.byteLength,
        storagePath: path,
        uploadedById: ctx.userId,
      })
      .returning({ id: projectDocument.id, fileName: projectDocument.fileName });
    if (!row) throw new Error("Document version insert failed");
    await recordAudit(tx, scoped, {
      entity: "project_document",
      entityId: row.id,
      action: "project.document.version",
      projectId: d.projectId,
      before: { id: d.id, fileName: d.fileName, version: d.version },
      after: { fileName: row.fileName, version, seriesId: d.seriesId },
    });
    return { ...row, version };
  });
}

/**
 * Recategorise or re-date a document. Category and date apply to every version of the series
 * (they describe the document, not one file); the note applies to this file only.
 */
export async function updateProjectDocument(ctx: Ctx, documentId: string, meta: DocumentMeta) {
  const { d, scoped } = await liveDocument(ctx, documentId);
  assertCan(scoped, "document:write");
  const m = cleanMeta(meta);
  await db.transaction(async (tx) => {
    await tx
      .update(projectDocument)
      .set({ category: m.category, documentDate: m.documentDate })
      .where(
        and(
          eq(projectDocument.organizationId, ctx.organizationId),
          eq(projectDocument.seriesId, d.seriesId),
        ),
      );
    await tx.update(projectDocument).set({ note: m.note }).where(eq(projectDocument.id, d.id));
    await recordAudit(tx, scoped, {
      entity: "project_document",
      entityId: d.id,
      action: "project.document.update",
      projectId: d.projectId,
      before: { category: d.category, documentDate: d.documentDate, note: d.note },
      after: m,
    });
  });
}

/**
 * Soft-delete one file. Deleting the current version brings the latest remaining one back as
 * current, so a document never silently disappears because its newest file was wrong.
 */
export async function deleteProjectDocument(ctx: Ctx, documentId: string, reason?: string | null) {
  const { d, scoped } = await liveDocument(ctx, documentId);
  assertCan(scoped, "document:write");
  const why = reason?.trim() || null;
  if (why && why.length > MAX_NOTE)
    throw new ValidationError(`Keep the reason under ${MAX_NOTE} characters`);
  await db.transaction(async (tx) => {
    await tx
      .update(projectDocument)
      .set({ deletedAt: new Date(), deletedById: ctx.userId, supersededAt: null })
      .where(eq(projectDocument.id, d.id));
    let restored: { id: string; version: number } | null = null;
    if (!d.supersededAt) restored = await restoreLatest(tx, ctx, d.seriesId);
    await recordAudit(tx, scoped, {
      entity: "project_document",
      entityId: d.id,
      action: "project.document.delete",
      projectId: d.projectId,
      before: {
        fileName: d.fileName,
        category: d.category,
        version: d.version,
        current: !d.supersededAt,
      },
      after: restored ? { currentVersion: restored.version, currentId: restored.id } : null,
      reason: why,
    });
  });
}

async function restoreLatest(tx: Tx, ctx: Ctx, seriesId: string) {
  const [prev] = await tx
    .select({ id: projectDocument.id, version: projectDocument.version })
    .from(projectDocument)
    .where(
      and(
        eq(projectDocument.organizationId, ctx.organizationId),
        eq(projectDocument.seriesId, seriesId),
        isNull(projectDocument.deletedAt),
      ),
    )
    .orderBy(desc(projectDocument.version))
    .limit(1);
  if (!prev) return null;
  await tx
    .update(projectDocument)
    .set({ supersededAt: null })
    .where(eq(projectDocument.id, prev.id));
  return prev;
}

/** Every live file of a project, all versions; group with `groupDocuments` from lib/documents. */
export async function listProjectDocuments(ctx: Ctx, projectId: string) {
  const scoped = await projectCtx(ctx, projectId);
  if (!isInternal(scoped)) return [];
  return db
    .select({
      id: projectDocument.id,
      seriesId: projectDocument.seriesId,
      version: projectDocument.version,
      category: projectDocument.category,
      documentDate: projectDocument.documentDate,
      note: projectDocument.note,
      fileName: projectDocument.fileName,
      contentType: projectDocument.contentType,
      size: projectDocument.size,
      createdAt: projectDocument.createdAt,
      supersededAt: projectDocument.supersededAt,
      uploadedBy: user.name,
    })
    .from(projectDocument)
    .leftJoin(user, eq(user.id, projectDocument.uploadedById))
    .where(
      and(
        eq(projectDocument.organizationId, ctx.organizationId),
        eq(projectDocument.projectId, projectId),
        isNull(projectDocument.deletedAt),
      ),
    )
    .orderBy(desc(projectDocument.createdAt));
}
export type ProjectDocumentRow = Awaited<ReturnType<typeof listProjectDocuments>>[number];

/** Internal team only; the caller streams the bytes back with safe headers. */
export async function readProjectDocument(ctx: Ctx, documentId: string) {
  const { d } = await liveDocument(ctx, documentId);
  return {
    fileName: d.fileName,
    contentType: d.contentType,
    bytes: await readStoredFile(d.storagePath),
  };
}
