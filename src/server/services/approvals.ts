import "server-only";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { type Capability, type Ctx, assertCan } from "@/server/auth/permissions";
import { db, type Tx } from "@/server/db";
import { checklistProgress } from "@/lib/checklists";
import {
  approval,
  artifact,
  artifactVersion,
  checklistItem,
  page,
  project,
} from "@/server/db/schema";
import type { ApprovalDecision, ApprovalScope } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { supersedeOpenReviews } from "./client-reviews";
import { NotFoundError, ValidationError } from "./errors";

const APPROVAL_CAP: Record<ApprovalScope, Capability> = {
  design: "approval:design",
  qa: "approval:qa",
  client: "approval:client",
  release: "approval:release",
  internal: "approval:internal",
  seo: "approval:seo",
};

/** Design approvals bind to the design artifact; everything else to the build. */
const SCOPE_ARTIFACT: Record<ApprovalScope, "design" | "build"> = {
  design: "design",
  qa: "build",
  client: "build",
  release: "build",
  internal: "build",
  seo: "build",
};

async function loadPage(tx: Tx, ctx: Ctx, pageId: string) {
  const p = await tx.query.page.findFirst({
    columns: { id: true, projectId: true },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Page");
  return p;
}

/**
 * A new artifact version invalidates approvals bound to older versions of the same artifact,
 * and QA results recorded against an older build go back to `unrun`. Audited as automation.
 */
export async function invalidateForNewVersion(
  tx: Tx,
  ctx: Pick<Ctx, "organizationId">,
  a: { artifactId: string; pageId: string; projectId: string; kind: string },
  newVersionId: string,
) {
  const older = tx
    .select({ id: artifactVersion.id })
    .from(artifactVersion)
    .where(
      and(
        eq(artifactVersion.organizationId, ctx.organizationId),
        eq(artifactVersion.artifactId, a.artifactId),
        ne(artifactVersion.id, newVersionId),
      ),
    );
  const auto = { organizationId: ctx.organizationId, userId: null };
  const reason = "New version recorded";

  const invalidated = await tx
    .update(approval)
    .set({ invalidatedAt: new Date(), invalidatedReason: reason })
    .where(
      and(
        eq(approval.organizationId, ctx.organizationId),
        eq(approval.pageId, a.pageId),
        isNull(approval.invalidatedAt),
        inArray(approval.artifactVersionId, older),
      ),
    )
    .returning({ id: approval.id, scope: approval.scope, decision: approval.decision });
  for (const ap of invalidated) {
    await recordAudit(tx, auto, {
      actorType: "automation",
      entity: "approval",
      entityId: ap.id,
      action: "approval.invalidate",
      projectId: a.projectId,
      pageId: a.pageId,
      before: { decision: ap.decision, scope: ap.scope },
      after: { invalidated: true, newVersionId },
      reason,
    });
  }

  if (a.kind === "build") {
    // The client can't approve a build that is no longer the one on staging.
    await supersedeOpenReviews(tx, ctx.organizationId, a, newVersionId);
    const reset = await tx
      .update(checklistItem)
      .set({ status: "unrun", checkedAt: null, checkedById: null })
      .where(
        and(
          eq(checklistItem.organizationId, ctx.organizationId),
          eq(checklistItem.pageId, a.pageId),
          eq(checklistItem.kind, "qa"),
          inArray(checklistItem.artifactVersionId, older),
        ),
      )
      .returning({ id: checklistItem.id });
    if (reset.length > 0) {
      await recordAudit(tx, auto, {
        actorType: "automation",
        entity: "checklist_item",
        entityId: a.pageId,
        action: "qa.reset_for_new_build",
        projectId: a.projectId,
        pageId: a.pageId,
        after: { checklistItemIds: reset.map((r) => r.id), newVersionId },
        reason,
      });
    }
  }
  return { invalidatedApprovals: invalidated.length };
}

export async function recordArtifactVersion(
  ctx: Ctx,
  artifactId: string,
  input: {
    label?: string | null;
    url?: string | null;
    commitSha?: string | null;
    notes?: string | null;
  },
) {
  return db.transaction(async (tx) => {
    const [a] = await tx
      .select()
      .from(artifact)
      .where(and(eq(artifact.id, artifactId), eq(artifact.organizationId, ctx.organizationId)))
      .for("update");
    if (!a) throw new NotFoundError("Artifact");
    const p = await loadPage(tx, ctx, a.pageId);
    const scoped = await projectCtx(ctx, p.projectId);
    assertCan(scoped, a.kind === "design" ? "artifact:design" : "artifact:build");

    const last = await tx.query.artifactVersion.findFirst({
      columns: { version: true },
      where: eq(artifactVersion.artifactId, a.id),
      orderBy: (v, { desc }) => desc(v.version),
    });
    const [v] = await tx
      .insert(artifactVersion)
      .values({
        organizationId: ctx.organizationId,
        artifactId: a.id,
        version: (last?.version ?? 0) + 1,
        label: input.label ?? null,
        url: input.url ?? null,
        commitSha: input.commitSha ?? null,
        notes: input.notes ?? null,
        createdById: ctx.userId,
      })
      .returning();
    if (!v) throw new Error("Insert failed");
    await tx.update(artifact).set({ currentVersionId: v.id }).where(eq(artifact.id, a.id));
    await recordAudit(tx, scoped, {
      entity: "artifact",
      entityId: a.id,
      action: "artifact.version",
      projectId: p.projectId,
      pageId: a.pageId,
      before: { currentVersionId: a.currentVersionId },
      after: { currentVersionId: v.id, version: v.version },
    });
    const { invalidatedApprovals } = await invalidateForNewVersion(
      tx,
      ctx,
      { artifactId: a.id, pageId: a.pageId, projectId: p.projectId, kind: a.kind },
      v.id,
    );
    return { version: v, invalidatedApprovals };
  });
}

async function assertSeoInScope(tx: Tx, ctx: Ctx, projectId: string) {
  const proj = await tx.query.project.findFirst({
    columns: { seoOwner: true },
    where: and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)),
  });
  if (!proj) throw new NotFoundError("Project");
  if (proj.seoOwner === "not_in_scope")
    throw new ValidationError("SEO is not in scope for this project");
}

/** QA and SEO can only sign off once every mandatory check is passed or excluded with a reason. */
async function assertChecklistComplete(tx: Tx, ctx: Ctx, pageId: string, kind: "qa" | "seo") {
  const checks = await tx
    .select({
      label: checklistItem.label,
      status: checklistItem.status,
      mandatory: checklistItem.mandatory,
    })
    .from(checklistItem)
    .where(
      and(
        eq(checklistItem.organizationId, ctx.organizationId),
        eq(checklistItem.pageId, pageId),
        eq(checklistItem.kind, kind),
      ),
    );
  const progress = checklistProgress(checks);
  if (progress.complete) return;
  const name = kind === "qa" ? "QA checklist" : "SEO details";
  if (progress.total === 0) throw new ValidationError(`This page has no ${name} yet`);
  throw new ValidationError(
    `Finish the ${name} first (${progress.done} of ${progress.total} done). Still open: ${progress.open.map((o) => o.label).join(", ")}`,
  );
}

/** Records a decision bound to the artifact version current right now. */
export async function recordApproval(
  ctx: Ctx,
  pageId: string,
  input: { scope: ApprovalScope; decision: ApprovalDecision; comment?: string | null },
) {
  if (input.decision !== "approved" && !input.comment?.trim())
    throw new ValidationError("Explain what needs to change");
  // Design approval is the client's decision relayed by the BA: record how the client confirmed.
  if (input.scope === "design" && !input.comment?.trim())
    throw new ValidationError("Note how the client approved the design (call, email, meeting…)");

  return db.transaction(async (tx) => {
    const p = await loadPage(tx, ctx, pageId);
    const scoped = await projectCtx(ctx, p.projectId);
    assertCan(scoped, APPROVAL_CAP[input.scope]);

    const target = await tx.query.artifact.findFirst({
      columns: { currentVersionId: true },
      where: and(
        eq(artifact.organizationId, ctx.organizationId),
        eq(artifact.pageId, pageId),
        eq(artifact.kind, SCOPE_ARTIFACT[input.scope]),
      ),
    });
    if (!target?.currentVersionId)
      throw new ValidationError(`No ${SCOPE_ARTIFACT[input.scope]} version to review`);
    if (input.scope === "seo") await assertSeoInScope(tx, ctx, p.projectId);
    if (input.decision === "approved" && (input.scope === "qa" || input.scope === "seo"))
      await assertChecklistComplete(tx, ctx, pageId, input.scope);

    const [row] = await tx
      .insert(approval)
      .values({
        organizationId: ctx.organizationId,
        pageId,
        scope: input.scope,
        decision: input.decision,
        artifactVersionId: target.currentVersionId,
        reviewerId: ctx.userId,
        comment: input.comment?.trim() || null,
      })
      .returning();
    if (!row) throw new Error("Insert failed");
    await recordAudit(tx, scoped, {
      entity: "approval",
      entityId: row.id,
      action: `approval.${input.decision}`,
      projectId: p.projectId,
      pageId,
      after: { scope: row.scope, decision: row.decision, artifactVersionId: row.artifactVersionId },
      reason: row.comment,
    });
    return row;
  });
}
