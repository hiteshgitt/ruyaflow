import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, projectDocument, projectMember } from "@/server/db/schema";
import {
  addDocumentVersion,
  addProjectDocuments,
  deleteProjectDocument,
  listProjectDocuments,
  readProjectDocument,
  updateProjectDocument,
} from "@/server/services/documents";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { makeOrg, makeProject, makeUser } from "./fixtures";

let orgId: string;
let pm: Ctx;
let ba: Ctx;
let dev: Ctx;

const pdf = (name: string) =>
  new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])], name, {
    type: "application/pdf",
  });

async function join(ctx: Ctx, projectId: string) {
  await db
    .insert(projectMember)
    .values({ organizationId: orgId, projectId, userId: ctx.userId, role: ctx.role });
}

async function setup() {
  const p = await makeProject(orgId);
  await join(ba, p.id);
  await join(dev, p.id);
  return p.id;
}

async function upload(projectId: string, name = "prd.pdf") {
  const [row] = await addProjectDocuments(ba, projectId, [pdf(name)], { category: "prd" });
  if (!row) throw new Error("upload failed");
  return row;
}

beforeAll(async () => {
  orgId = await makeOrg("documents");
  pm = await makeUser(orgId, "project_manager");
  ba = await makeUser(orgId, "business_analyst");
  dev = await makeUser(orgId, "developer");
});

describe("project documents by category", () => {
  it("stores the category, date and note, and audits the upload", async () => {
    const projectId = await setup();
    await addProjectDocuments(ba, projectId, [pdf("sow.pdf"), pdf("sow-annex.pdf")], {
      category: "scope_of_work",
      documentDate: "2026-11-02",
      note: "  Signed by the client ",
    });
    const rows = await listProjectDocuments(dev, projectId);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r).toMatchObject({
        category: "scope_of_work",
        documentDate: "2026-11-02",
        note: "Signed by the client",
        version: 1,
        seriesId: r.id,
      });
    }
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, projectId), eq(auditEvent.action, "project.document")),
    });
    expect(audit?.actorId).toBe(ba.userId);
  });

  it("requires a meeting date for minutes of meeting", async () => {
    const projectId = await setup();
    await expect(
      addProjectDocuments(ba, projectId, [pdf("mom.pdf")], { category: "mom" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      addProjectDocuments(ba, projectId, [pdf("mom.pdf")], {
        category: "mom",
        documentDate: "02/03/2026",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await addProjectDocuments(ba, projectId, [pdf("mom.pdf")], {
      category: "mom",
      documentDate: "2026-03-02",
    });
    expect(await listProjectDocuments(ba, projectId)).toHaveLength(1);
  });

  it("only document writers upload, edit or delete; developers read", async () => {
    const projectId = await setup();
    await expect(
      addProjectDocuments(dev, projectId, [pdf("x.pdf")], { category: "other" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const doc = await upload(projectId);
    await expect(addDocumentVersion(dev, doc.id, pdf("x.pdf"))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(updateProjectDocument(dev, doc.id, { category: "other" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(deleteProjectDocument(dev, doc.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await readProjectDocument(dev, doc.id)).fileName).toBe("prd.pdf");
  });

  it("a new version supersedes the current one and keeps the history", async () => {
    const projectId = await setup();
    const v1 = await upload(projectId, "prd-v1.pdf");
    const v2 = await addDocumentVersion(pm, v1.id, pdf("prd-v2.pdf"), "Client feedback");
    expect(v2.version).toBe(2);
    // Versioning from an old id still appends to the end of the series.
    const v3 = await addDocumentVersion(ba, v2.id, pdf("prd-v3.pdf"));
    expect(v3.version).toBe(3);

    const rows = await listProjectDocuments(ba, projectId);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.seriesId))).toEqual(new Set([v1.id]));
    const current = rows.filter((r) => !r.supersededAt);
    expect(current.map((r) => r.fileName)).toEqual(["prd-v3.pdf"]);
    expect(rows.every((r) => r.category === "prd")).toBe(true);
    expect(rows.find((r) => r.id === v2.id)?.note).toBe("Client feedback");
  });

  it("recategorising applies to every version; the note only to the file edited", async () => {
    const projectId = await setup();
    const v1 = await upload(projectId);
    const v2 = await addDocumentVersion(ba, v1.id, pdf("prd-v2.pdf"), "Second draft");
    await expect(updateProjectDocument(ba, v2.id, { category: "mom" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await updateProjectDocument(ba, v2.id, {
      category: "mom",
      documentDate: "2026-12-01",
      note: "Kickoff minutes",
    });
    const rows = await listProjectDocuments(ba, projectId);
    expect(rows.every((r) => r.category === "mom" && r.documentDate === "2026-12-01")).toBe(true);
    expect(rows.find((r) => r.id === v1.id)?.note).toBeNull();
    expect(rows.find((r) => r.id === v2.id)?.note).toBe("Kickoff minutes");
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, v2.id), eq(auditEvent.action, "project.document.update")),
    });
    expect(audit?.before).toMatchObject({ category: "prd" });
  });

  it("deleting the current version brings the previous one back; deletes are soft and audited", async () => {
    const projectId = await setup();
    const v1 = await upload(projectId);
    const v2 = await addDocumentVersion(ba, v1.id, pdf("prd-v2.pdf"));
    await deleteProjectDocument(ba, v2.id, "Wrong file");

    const rows = await listProjectDocuments(ba, projectId);
    expect(rows.map((r) => r.id)).toEqual([v1.id]);
    expect(rows[0]?.supersededAt).toBeNull();
    await expect(readProjectDocument(ba, v2.id)).rejects.toBeInstanceOf(NotFoundError);

    const stored = await db.query.projectDocument.findFirst({
      where: eq(projectDocument.id, v2.id),
    });
    expect(stored?.deletedAt).toBeInstanceOf(Date);
    expect(stored?.deletedById).toBe(ba.userId);
    const audit = await db.query.auditEvent.findFirst({
      where: and(eq(auditEvent.entityId, v2.id), eq(auditEvent.action, "project.document.delete")),
    });
    expect(audit?.reason).toBe("Wrong file");

    // A later version continues numbering past the deleted one.
    const v3 = await addDocumentVersion(ba, v1.id, pdf("prd-v3.pdf"));
    expect(v3.version).toBe(3);
  });

  it("deleting an earlier version leaves the current one in place", async () => {
    const projectId = await setup();
    const v1 = await upload(projectId);
    const v2 = await addDocumentVersion(ba, v1.id, pdf("prd-v2.pdf"));
    await deleteProjectDocument(ba, v1.id);
    const rows = await listProjectDocuments(ba, projectId);
    expect(rows.map((r) => [r.id, r.supersededAt])).toEqual([[v2.id, null]]);
  });
});
