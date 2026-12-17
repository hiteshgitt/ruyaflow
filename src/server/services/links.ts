import "server-only";
import { and, eq } from "drizzle-orm";
import { type Ctx, assertCan } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { artifact, artifactVersion, page } from "@/server/db/schema";
import { projectCtx } from "./access";
import { invalidateForNewVersion } from "./approvals";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { queueRunForNewBuild } from "./site-checks";

export type LinkKind = "design" | "build";

const TITLE: Record<LinkKind, string> = { design: "Figma design", build: "Staging build" };

export function normalizeLink(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ValidationError("Enter a full link starting with https://");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new ValidationError("Only http(s) links are allowed");
  return url.toString();
}

/**
 * Designers set the Figma link, developers the staging link. Each change is a new immutable
 * artifact version, so approvals given on the old link go back to review.
 */
export async function setPageLink(ctx: Ctx, pageId: string, kind: LinkKind, rawUrl: string) {
  const url = normalizeLink(rawUrl);
  return db.transaction(async (tx) => {
    const p = await tx.query.page.findFirst({
      columns: { id: true, projectId: true },
      where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
    });
    if (!p) throw new NotFoundError("Page");
    const scoped = await projectCtx(ctx, p.projectId);
    assertCan(scoped, kind === "design" ? "artifact:design" : "artifact:build");

    let [a] = await tx
      .select()
      .from(artifact)
      .where(
        and(
          eq(artifact.organizationId, ctx.organizationId),
          eq(artifact.pageId, pageId),
          eq(artifact.kind, kind),
        ),
      )
      .for("update");
    if (!a) {
      [a] = await tx
        .insert(artifact)
        .values({ organizationId: ctx.organizationId, pageId, kind, title: TITLE[kind] })
        .returning();
      if (!a) throw new Error("Insert failed");
    }

    const current = a.currentVersionId
      ? await tx.query.artifactVersion.findFirst({
          columns: { url: true },
          where: and(
            eq(artifactVersion.id, a.currentVersionId),
            eq(artifactVersion.organizationId, ctx.organizationId),
          ),
        })
      : undefined;
    if (current?.url === url) return { changed: false, invalidatedApprovals: 0 };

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
        url,
        createdById: ctx.userId,
      })
      .returning();
    if (!v) throw new Error("Insert failed");
    await tx.update(artifact).set({ currentVersionId: v.id }).where(eq(artifact.id, a.id));
    await recordAudit(tx, scoped, {
      entity: "artifact",
      entityId: a.id,
      action: "artifact.link",
      projectId: p.projectId,
      pageId,
      before: { url: current?.url ?? null },
      after: { url, version: v.version },
    });
    const { invalidatedApprovals } = await invalidateForNewVersion(
      tx,
      ctx,
      { artifactId: a.id, pageId, projectId: p.projectId, kind },
      v.id,
    );
    // A new staging build gets automated checks; results are evidence for QA, not a sign-off.
    if (kind === "build")
      await queueRunForNewBuild(tx, ctx, {
        pageId,
        projectId: p.projectId,
        artifactVersionId: v.id,
        url,
      });
    return { changed: true, invalidatedApprovals };
  });
}
