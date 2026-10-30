import "server-only";
import { and, desc, eq } from "drizzle-orm";
import {
  MAX_ATTACHMENTS_PER_UPLOAD,
  MAX_DOCUMENT_BYTES,
  cleanFileName,
  sniffDocumentType,
} from "@/lib/uploads";
import { type Ctx, ForbiddenError, assertCan, isInternal } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { projectDocument, user } from "@/server/db/schema";
import { readStoredFile, saveFile } from "@/server/storage";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";

/** Project plans, briefs and sitemaps uploaded by the BA or PM. Internal team only. */
export async function addProjectDocuments(ctx: Ctx, projectId: string, files: File[]) {
  const scoped = await projectCtx(ctx, projectId);
  assertCan(scoped, "document:write");
  if (files.length === 0) throw new ValidationError("Choose at least one file");
  if (files.length > MAX_ATTACHMENTS_PER_UPLOAD)
    throw new ValidationError(`Upload at most ${MAX_ATTACHMENTS_PER_UPLOAD} files at a time`);

  const prepared = [];
  for (const f of files) {
    const name = cleanFileName(f.name);
    if (f.size === 0) throw new ValidationError(`${name} is empty`);
    if (f.size > MAX_DOCUMENT_BYTES) throw new ValidationError(`${name} is larger than 10 MB`);
    const bytes = new Uint8Array(await f.arrayBuffer());
    const type = sniffDocumentType(bytes, name);
    if (!type)
      throw new ValidationError(`${name} isn't a PDF, image, Word, Excel or PowerPoint file`);
    prepared.push({ bytes, type, name });
  }

  // Write bytes first; a DB failure leaves an orphan file, never a row pointing at nothing.
  const stored: ((typeof prepared)[number] & { path: string })[] = [];
  for (const f of prepared)
    stored.push({ ...f, path: await saveFile(ctx.organizationId, f.bytes) });

  return db.transaction(async (tx) => {
    const rows = await tx
      .insert(projectDocument)
      .values(
        stored.map((f) => ({
          organizationId: ctx.organizationId,
          projectId,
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
      after: { files: rows.map((r) => r.fileName) },
    });
    return rows;
  });
}

export async function listProjectDocuments(ctx: Ctx, projectId: string) {
  const scoped = await projectCtx(ctx, projectId);
  if (!isInternal(scoped)) return [];
  return db
    .select({
      id: projectDocument.id,
      fileName: projectDocument.fileName,
      contentType: projectDocument.contentType,
      size: projectDocument.size,
      createdAt: projectDocument.createdAt,
      uploadedBy: user.name,
    })
    .from(projectDocument)
    .leftJoin(user, eq(user.id, projectDocument.uploadedById))
    .where(
      and(
        eq(projectDocument.organizationId, ctx.organizationId),
        eq(projectDocument.projectId, projectId),
      ),
    )
    .orderBy(desc(projectDocument.createdAt));
}
export type ProjectDocumentRow = Awaited<ReturnType<typeof listProjectDocuments>>[number];

/** Internal team only; the caller streams the bytes back with safe headers. */
export async function readProjectDocument(ctx: Ctx, documentId: string) {
  const d = await db.query.projectDocument.findFirst({
    where: and(
      eq(projectDocument.id, documentId),
      eq(projectDocument.organizationId, ctx.organizationId),
    ),
  });
  if (!d) throw new NotFoundError("Document");
  const scoped = await projectCtx(ctx, d.projectId);
  if (!isInternal(scoped))
    throw new ForbiddenError("comment:internal", "Project documents are internal");
  return {
    fileName: d.fileName,
    contentType: d.contentType,
    bytes: await readStoredFile(d.storagePath),
  };
}
