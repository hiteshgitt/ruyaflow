import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { DEFAULT_QA_CHECKS, DEFAULT_SEO_CHECKS, NOTE_REQUIRED } from "@/lib/checklists";
import { type Capability, type Ctx, assertCan } from "@/server/auth/permissions";
import { db, type Tx } from "@/server/db";
import { artifact, checklistItem, page, project } from "@/server/db/schema";
import type { CheckStatus, ChecklistKind, SeoOwner } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { normalizeLink } from "./links";

const CHECK_CAP: Record<ChecklistKind, Capability> = {
  handoff: "checklist:handoff",
  implementation: "checklist:implementation",
  qa: "checklist:qa",
  release: "approval:release",
  seo: "checklist:seo",
};

/** QA and SEO results apply to the staging build they were checked on. */
const BUILD_BOUND: ReadonlySet<ChecklistKind> = new Set(["qa", "seo"]);

/** Default QA checks (and SEO details when in scope) for a newly created page. */
export function defaultChecklistRows(organizationId: string, pageId: string, withSeo: boolean) {
  const rows = (kind: "qa" | "seo", labels: readonly string[]) =>
    labels.map((label) => ({ organizationId, pageId, kind, label, mandatory: true }));
  return [...rows("qa", DEFAULT_QA_CHECKS), ...(withSeo ? rows("seo", DEFAULT_SEO_CHECKS) : [])];
}

export type ChecklistUpdate = {
  status: CheckStatus;
  note?: string | null;
  evidenceUrl?: string | null;
};

/** Marks one check. Failed, skipped, excluded or unavailable results must say why. */
export async function updateChecklistItem(ctx: Ctx, itemId: string, input: ChecklistUpdate) {
  const note = input.note?.trim() || null;
  if (NOTE_REQUIRED.has(input.status) && !note)
    throw new ValidationError(`Add a note explaining why this check is ${input.status}`);
  const evidenceUrl = input.evidenceUrl?.trim() ? normalizeLink(input.evidenceUrl) : null;

  return db.transaction(async (tx) => {
    const [item] = await tx
      .select({ c: checklistItem, projectId: page.projectId })
      .from(checklistItem)
      .innerJoin(
        page,
        and(eq(page.id, checklistItem.pageId), eq(page.organizationId, ctx.organizationId)),
      )
      .where(
        and(eq(checklistItem.id, itemId), eq(checklistItem.organizationId, ctx.organizationId)),
      )
      .for("update", { of: checklistItem });
    if (!item) throw new NotFoundError("Check");
    const { c, projectId } = item;
    const scoped = await projectCtx(ctx, projectId);
    assertCan(scoped, CHECK_CAP[c.kind]);
    if (c.kind === "seo") await assertSeoInScope(tx, ctx, projectId);

    const build = BUILD_BOUND.has(c.kind)
      ? await tx.query.artifact.findFirst({
          columns: { currentVersionId: true },
          where: and(
            eq(artifact.organizationId, ctx.organizationId),
            eq(artifact.pageId, c.pageId),
            eq(artifact.kind, "build"),
          ),
        })
      : undefined;
    const unrun = input.status === "unrun";
    const [row] = await tx
      .update(checklistItem)
      .set({
        status: input.status,
        note,
        evidenceUrl,
        artifactVersionId: build ? (build.currentVersionId ?? null) : c.artifactVersionId,
        checkedById: unrun ? null : ctx.userId,
        checkedAt: unrun ? null : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(checklistItem.id, c.id))
      .returning();
    if (!row) throw new Error("Update failed");
    await recordAudit(tx, scoped, {
      entity: "checklist_item",
      entityId: c.id,
      action: `checklist.${c.kind}.update`,
      projectId,
      pageId: c.pageId,
      before: { label: c.label, status: c.status, note: c.note, evidenceUrl: c.evidenceUrl },
      after: { label: row.label, status: row.status, note: row.note, evidenceUrl: row.evidenceUrl },
      reason: note,
    });
    return row;
  });
}

async function assertSeoInScope(tx: Tx, ctx: Ctx, projectId: string) {
  const proj = await tx.query.project.findFirst({
    columns: { seoOwner: true },
    where: and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)),
  });
  if (proj?.seoOwner === "not_in_scope")
    throw new ValidationError("SEO is not in scope for this project");
}

/**
 * Who handles SEO: the client's own team, our team, or nobody. Bringing SEO into scope adds the
 * SEO details checklist to every page that lacks it; taking it out keeps existing details.
 */
export async function setProjectSeoOwner(ctx: Ctx, projectId: string, owner: SeoOwner) {
  return db.transaction(async (tx) => {
    const scoped = await projectCtx(ctx, projectId);
    assertCan(scoped, "project:manage");
    const [before] = await tx
      .select({ seoOwner: project.seoOwner })
      .from(project)
      .where(and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)))
      .for("update");
    if (!before) throw new NotFoundError("Project");
    if (before.seoOwner === owner) return { changed: false, addedChecks: 0 };

    await tx
      .update(project)
      .set({ seoOwner: owner, updatedAt: new Date() })
      .where(and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)));

    let addedChecks = 0;
    if (owner !== "not_in_scope") {
      const pages = await tx
        .select({ id: page.id })
        .from(page)
        .where(and(eq(page.organizationId, ctx.organizationId), eq(page.projectId, projectId)));
      const pageIds = pages.map((p) => p.id);
      const existing =
        pageIds.length === 0
          ? []
          : await tx
              .select({ pageId: checklistItem.pageId, label: checklistItem.label })
              .from(checklistItem)
              .where(
                and(
                  eq(checklistItem.organizationId, ctx.organizationId),
                  eq(checklistItem.kind, "seo"),
                  inArray(checklistItem.pageId, pageIds),
                ),
              );
      const have = new Set(existing.map((e) => `${e.pageId}\u0000${e.label}`));
      const missing = pageIds.flatMap((pageId) =>
        DEFAULT_SEO_CHECKS.filter((label) => !have.has(`${pageId}\u0000${label}`)).map((label) => ({
          organizationId: ctx.organizationId,
          pageId,
          kind: "seo" as const,
          label,
          mandatory: true,
        })),
      );
      if (missing.length > 0) await tx.insert(checklistItem).values(missing);
      addedChecks = missing.length;
    }
    await recordAudit(tx, scoped, {
      entity: "project",
      entityId: projectId,
      action: "project.seo_owner",
      projectId,
      before: { seoOwner: before.seoOwner },
      after: { seoOwner: owner, addedChecks },
    });
    return { changed: true, addedChecks };
  });
}
