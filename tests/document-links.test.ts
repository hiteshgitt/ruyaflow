import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, projectMember } from "@/server/db/schema";
import { createChangeRequest } from "@/server/services/change-requests";
import {
  addDocumentVersion,
  addProjectDocuments,
  changeRequestDocuments,
  deleteProjectDocument,
  listDocumentLinks,
  listPageDocuments,
  setDocumentLinks,
} from "@/server/services/documents";
import { NotFoundError } from "@/server/services/errors";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

let orgId: string;
let ba: Ctx;
let dev: Ctx;
let client: Ctx;

const pdf = (name: string) =>
  new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])], name, {
    type: "application/pdf",
  });

async function setup() {
  const p = await makeProject(orgId);
  for (const c of [ba, dev, client])
    await db
      .insert(projectMember)
      .values({ organizationId: orgId, projectId: p.id, userId: c.userId, role: c.role });
  const home = await makePage(orgId, p.id);
  const pricing = await makePage(orgId, p.id);
  return { projectId: p.id, home, pricing };
}

async function upload(projectId: string, name: string, category: "prd" | "content" | "mom") {
  const [row] = await addProjectDocuments(ba, projectId, [pdf(name)], {
    category,
    documentDate: category === "mom" ? "2026-12-01" : null,
  });
  if (!row) throw new Error("upload failed");
  return row;
}

beforeAll(async () => {
  orgId = await makeOrg("document-links");
  ba = await makeUser(orgId, "business_analyst");
  dev = await makeUser(orgId, "developer");
  client = await makeUser(orgId, "client_reviewer");
});

describe("documents linked to pages and change requests", () => {
  it("shows linked documents with the note, plus project-wide ones, on the page", async () => {
    const { projectId, home, pricing } = await setup();
    const prd = await upload(projectId, "prd.pdf", "prd");
    const copy = await upload(projectId, "pricing-copy.pdf", "content");
    await upload(projectId, "unrelated-copy.pdf", "content");
    await setDocumentLinks(ba, copy.id, {
      pages: [{ pageId: pricing.id, note: " §2 plan names " }],
      changeRequestIds: [],
    });

    const onPricing = await listPageDocuments(dev, pricing.id);
    expect(onPricing.linked.map((d) => [d.fileName, d.note])).toEqual([
      ["pricing-copy.pdf", "§2 plan names"],
    ]);
    expect(onPricing.projectWide.map((d) => d.id)).toEqual([prd.id]);
    const onHome = await listPageDocuments(dev, home.id);
    expect(onHome.linked).toEqual([]);

    const [audit] = await db
      .select()
      .from(auditEvent)
      .where(
        and(eq(auditEvent.organizationId, orgId), eq(auditEvent.action, "project.document.links")),
      );
    expect(audit?.after).toMatchObject({ pages: [{ pageId: pricing.id, note: "§2 plan names" }] });
  });

  it("keeps links on a new version and drops them from view when the document is deleted", async () => {
    const { projectId, pricing } = await setup();
    const copy = await upload(projectId, "copy.pdf", "content");
    await setDocumentLinks(ba, copy.id, { pages: [{ pageId: pricing.id }], changeRequestIds: [] });
    const v2 = await addDocumentVersion(ba, copy.id, pdf("copy-v2.pdf"));
    const after = await listPageDocuments(dev, pricing.id);
    expect(after.linked.map((d) => [d.id, d.version])).toEqual([[v2.id, 2]]);

    await deleteProjectDocument(ba, v2.id);
    await deleteProjectDocument(ba, copy.id);
    expect((await listPageDocuments(dev, pricing.id)).linked).toEqual([]);
  });

  it("links change requests and lists them per request", async () => {
    const { projectId, pricing } = await setup();
    const mom = await upload(projectId, "call-notes.pdf", "mom");
    const cr = await createChangeRequest(ba, projectId, {
      title: "Add annual plans",
      type: "development",
      source: "client",
      requestedByName: "Client on the 1 Dec call",
      pageIds: [pricing.id],
    });
    await setDocumentLinks(ba, mom.id, { pages: [], changeRequestIds: [cr.id] });
    const byCr = await changeRequestDocuments(dev, projectId);
    expect(byCr[cr.id]?.map((d) => d.fileName)).toEqual(["call-notes.pdf"]);
    const links = await listDocumentLinks(ba, projectId);
    // A first upload starts its own series: the series id is its id.
    expect(links.bySeries[mom.id]?.changes.map((c) => c.id)).toEqual([cr.id]);

    // Replacing the set removes what is no longer listed.
    await setDocumentLinks(ba, mom.id, { pages: [{ pageId: pricing.id }], changeRequestIds: [] });
    expect((await changeRequestDocuments(dev, projectId))[cr.id]).toBeUndefined();
  });

  it("only the BA/PM can link, only to their own project, and clients never see documents", async () => {
    const { projectId, pricing } = await setup();
    const other = await setup();
    const copy = await upload(projectId, "copy.pdf", "content");
    await expect(
      setDocumentLinks(dev, copy.id, { pages: [{ pageId: pricing.id }], changeRequestIds: [] }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      setDocumentLinks(ba, copy.id, { pages: [{ pageId: other.home.id }], changeRequestIds: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);

    await setDocumentLinks(ba, copy.id, { pages: [{ pageId: pricing.id }], changeRequestIds: [] });
    expect(await listPageDocuments(client, pricing.id)).toEqual({ linked: [], projectWide: [] });
    expect(await changeRequestDocuments(client, projectId)).toEqual({});

    const otherOrg = await makeOrg("document-links-other");
    const outsider = await makeUser(otherOrg, "org_admin");
    await expect(listPageDocuments(outsider, pricing.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      setDocumentLinks(outsider, copy.id, { pages: [], changeRequestIds: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
