"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { ValidationError } from "@/server/services/errors";
import { getCtx } from "@/server/auth/session";
import {
  DOCUMENT_CATEGORIES,
  PAGE_PRIORITIES,
  PROJECT_CATEGORIES,
  ROLES,
  SEO_OWNERS,
} from "@/server/db/schema/enums";
import { setProjectSeoOwner as setProjectSeoOwnerSvc } from "@/server/services/checklists";
import type { DuplicatePage } from "@/lib/sitemap";
import { PAGE_ROLE_SLOTS } from "@/lib/team";
import {
  addPageAssignee as addPageAssigneeSvc,
  assignPageRole as assignPageRoleSvc,
  removePageAssignee as removePageAssigneeSvc,
  setProjectLead as setProjectLeadSvc,
} from "@/server/services/assignments";
import {
  addDocumentVersion as addDocumentVersionSvc,
  addProjectDocuments,
  deleteProjectDocument as deleteProjectDocumentSvc,
  updateProjectDocument as updateProjectDocumentSvc,
} from "@/server/services/documents";
import {
  addPages as addPagesSvc,
  findDuplicatePages,
  addProjectMember as addProjectMemberSvc,
  clearKickoff as clearKickoffSvc,
  createProject as createProjectSvc,
  recordKickoff as recordKickoffSvc,
  setProjectCategory as setProjectCategorySvc,
  updateProjectMember as updateProjectMemberSvc,
} from "@/server/services/projects";

const id = z.string().min(1).max(64);
const date = z.iso.date().or(z.literal("")).optional();
const projectRole = z.enum(ROLES).exclude(["org_admin"]);
const projectCategory = z.enum(PROJECT_CATEGORIES);

const projectInput = z.object({
  name: z.string().trim().min(1, "Name the project").max(200),
  category: projectCategory,
  clientName: z.string().trim().max(200).optional(),
  startDate: date,
  targetLaunchDate: date,
});

export async function createProject(
  input: z.input<typeof projectInput>,
): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const row = await createProjectSvc(ctx, parse(projectInput, input));
    return { id: row.id };
  });
}

const categoryInput = z.object({ projectId: id, category: projectCategory });

export async function setProjectCategory(
  input: z.input<typeof categoryInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(categoryInput, input);
    await setProjectCategorySvc(ctx, v.projectId, v.category);
    return null;
  });
}

const pagesInput = z.object({
  projectId: id,
  pages: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        path: z.string().trim().max(500).optional(),
        section: z.string().trim().max(200).optional(),
        priority: z.enum(PAGE_PRIORITIES).optional(),
      }),
    )
    .min(1, "Add at least one page")
    .max(500, "Add at most 500 pages at a time"),
  /** Set once the user has seen the duplicate warning and chosen to create them anyway. */
  allowDuplicates: z.boolean().optional(),
});

/** Creates nothing and returns `duplicates` when some pages already exist, so the UI can ask first. */
export async function addPages(
  input: z.input<typeof pagesInput>,
): Promise<ActionResult<{ count: number; duplicates: DuplicatePage[] }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(pagesInput, input);
    if (!v.allowDuplicates) {
      const duplicates = await findDuplicatePages(ctx, v.projectId, v.pages);
      if (duplicates.length > 0) return { count: 0, duplicates };
    }
    const rows = await addPagesSvc(ctx, v.projectId, v.pages, {
      allowDuplicates: v.allowDuplicates,
    });
    return { count: rows.length, duplicates: [] };
  });
}

const memberInput = z.object({ projectId: id, userId: id, role: projectRole });

export async function addProjectMember(
  input: z.input<typeof memberInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(memberInput, input);
    await addProjectMemberSvc(ctx, v.projectId, v.userId, v.role);
    return null;
  });
}

const updateInput = z.object({ projectMemberId: id, role: projectRole.nullable() });

export async function updateProjectMember(
  input: z.input<typeof updateInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(updateInput, input);
    await updateProjectMemberSvc(ctx, v.projectMemberId, v.role);
    return null;
  });
}

const seoOwnerInput = z.object({ projectId: id, owner: z.enum(SEO_OWNERS) });

export async function setProjectSeoOwner(
  input: z.input<typeof seoOwnerInput>,
): Promise<ActionResult<{ changed: boolean; addedChecks: number }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(seoOwnerInput, input);
    return setProjectSeoOwnerSvc(ctx, v.projectId, v.owner);
  });
}

const leadInput = z.object({ projectMemberId: id, isLead: z.boolean() });

export async function setProjectLead(
  input: z.input<typeof leadInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(leadInput, input);
    await setProjectLeadSvc(ctx, v.projectMemberId, v.isLead);
    return null;
  });
}

const kickoffInput = z.object({
  projectId: id,
  note: z.string().trim().min(1, "Note how the client approved").max(2000),
});

export async function recordKickoff(
  input: z.input<typeof kickoffInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(kickoffInput, input);
    await recordKickoffSvc(ctx, v.projectId, v.note);
    return null;
  });
}

const clearKickoffInput = z.object({
  projectId: id,
  reason: z.string().trim().min(1, "Say why").max(2000),
});

export async function clearKickoff(
  input: z.input<typeof clearKickoffInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(clearKickoffInput, input);
    await clearKickoffSvc(ctx, v.projectId, v.reason);
    return null;
  });
}

const assignRoleInput = z.object({
  pageId: id,
  slot: z.enum(PAGE_ROLE_SLOTS),
  userId: id.nullable(),
});

export async function assignPageRole(
  input: z.input<typeof assignRoleInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(assignRoleInput, input);
    await assignPageRoleSvc(ctx, v.pageId, v.slot, v.userId);
    return null;
  });
}

const extraInput = z.object({ pageId: id, slot: z.enum(PAGE_ROLE_SLOTS), userId: id });

/** Add another person beside the main designer/developer/QA/SEO on a page. */
export async function addPageAssignee(
  input: z.input<typeof extraInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(extraInput, input);
    await addPageAssigneeSvc(ctx, v.pageId, v.slot, v.userId);
    return null;
  });
}

export async function removePageAssignee(
  input: z.input<typeof extraInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(extraInput, input);
    await removePageAssigneeSvc(ctx, v.pageId, v.slot, v.userId);
    return null;
  });
}

const documentMeta = z.object({
  category: z.enum(DOCUMENT_CATEGORIES, "Choose what kind of document this is"),
  documentDate: z.iso.date("Enter a valid date").or(z.literal("")).nullish(),
  note: z.string().trim().max(300).nullish(),
});
const formText = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v : null;
};
const formFiles = (fd: FormData) =>
  fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);

/**
 * FormData: `projectId`, `category`, optional `documentDate` (required for minutes) and `note`,
 * plus one or more `files`. File type is checked by content in the service.
 */
export async function uploadProjectDocuments(
  formData: FormData,
): Promise<ActionResult<{ count: number }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const projectId = parse(id, formData.get("projectId"));
    const meta = parse(documentMeta, {
      category: formText(formData, "category"),
      documentDate: formText(formData, "documentDate"),
      note: formText(formData, "note"),
    });
    const rows = await addProjectDocuments(ctx, projectId, formFiles(formData), meta);
    return { count: rows.length };
  });
}

/** FormData: `documentId`, one file in `files`, optional `note`. */
export async function uploadDocumentVersion(
  formData: FormData,
): Promise<ActionResult<{ version: number }>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const documentId = parse(id, formData.get("documentId"));
    const note = parse(z.string().trim().max(300).nullish(), formText(formData, "note"));
    const [file, ...rest] = formFiles(formData);
    if (!file || rest.length > 0) throw new ValidationError("Choose one file");
    const row = await addDocumentVersionSvc(ctx, documentId, file, note);
    return { version: row.version };
  });
}

const updateDocInput = documentMeta.extend({ documentId: id });

export async function updateProjectDocument(
  input: z.input<typeof updateDocInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const { documentId, ...meta } = parse(updateDocInput, input);
    await updateProjectDocumentSvc(ctx, documentId, meta);
    return null;
  });
}

const deleteDocInput = z.object({
  documentId: id,
  reason: z.string().trim().max(300).optional(),
});

export async function deleteProjectDocument(
  input: z.input<typeof deleteDocInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(deleteDocInput, input);
    await deleteProjectDocumentSvc(ctx, v.documentId, v.reason);
    return null;
  });
}
