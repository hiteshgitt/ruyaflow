import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import {
  type InsightChange,
  type InsightPage,
  type InsightReview,
  type ProjectInsights,
  projectInsights,
} from "@/lib/delivery-insights";
import type { StageMove } from "@/lib/time";
import type { Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, clientReview, page, project } from "@/server/db/schema";
import { STAGES, type ProjectStatus, type Stage } from "@/server/db/schema/enums";
import { listChangeRequests } from "./change-requests";
import { teamTimeProjects } from "./team-time";

const asStage = (v: unknown): Stage | null =>
  typeof v === "string" && (STAGES as readonly string[]).includes(v) ? (v as Stage) : null;
const stageOf = (json: unknown) =>
  json && typeof json === "object" && "stage" in json
    ? asStage((json as { stage: unknown }).stage)
    : null;

export type ProjectInsightRow = {
  id: string;
  name: string;
  status: ProjectStatus;
  insights: ProjectInsights;
};

/**
 * Delivery-flow measures per project and across all of them, for the projects whose team
 * reports the caller may see (PM, BA, team leads). Read-only; built from recorded events.
 */
export async function getDeliveryInsights(ctx: Ctx, now = new Date()) {
  const visible = await teamTimeProjects(ctx);
  if (visible.length === 0) return { projects: [], overall: null };
  const ids = visible.map((p) => p.id);
  const org = ctx.organizationId;

  const [projects, pages, moves, reviews, changeLists] = await Promise.all([
    db
      .select({ id: project.id, name: project.name, status: project.status })
      .from(project)
      .where(and(eq(project.organizationId, org), inArray(project.id, ids))),
    db
      .select({
        id: page.id,
        projectId: page.projectId,
        createdAt: page.createdAt,
        stage: page.stage,
      })
      .from(page)
      .where(and(eq(page.organizationId, org), inArray(page.projectId, ids))),
    db
      .select({
        pageId: auditEvent.pageId,
        action: auditEvent.action,
        before: auditEvent.before,
        after: auditEvent.after,
        createdAt: auditEvent.createdAt,
      })
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.organizationId, org),
          inArray(auditEvent.projectId, ids),
          inArray(auditEvent.action, ["stage.advance", "stage.rework"]),
        ),
      ),
    db
      .select({
        projectId: clientReview.projectId,
        pageId: clientReview.pageId,
        sharedAt: clientReview.createdAt,
        decidedAt: clientReview.decidedAt,
        status: clientReview.status,
      })
      .from(clientReview)
      .where(and(eq(clientReview.organizationId, org), inArray(clientReview.projectId, ids))),
    Promise.all(ids.map((id) => listChangeRequests(ctx, id).then((l) => [id, l.rows] as const))),
  ]);

  const movesByPage = new Map<string, StageMove[]>();
  for (const m of moves) {
    const from = stageOf(m.before);
    const to = stageOf(m.after);
    if (!m.pageId || !from || !to) continue;
    const list = movesByPage.get(m.pageId) ?? [];
    list.push({ at: m.createdAt, from, to, rework: m.action === "stage.rework" });
    movesByPage.set(m.pageId, list);
  }
  const changesByProject = new Map(changeLists);

  const inputs = (projectId: string | null) => {
    const ps: InsightPage[] = pages
      .filter((p) => projectId === null || p.projectId === projectId)
      .map((p) => ({ createdAt: p.createdAt, stage: p.stage, moves: movesByPage.get(p.id) ?? [] }));
    const rs: InsightReview[] = reviews.filter(
      (r) => projectId === null || r.projectId === projectId,
    );
    const cs: InsightChange[] = (
      projectId === null
        ? [...changesByProject.values()].flat()
        : (changesByProject.get(projectId) ?? [])
    ).map((c) => ({
      status: c.status,
      estimateMinutes: c.estimateMinutes,
      actualMinutes: c.actualMinutes,
      billable: c.billable,
      scheduleImpactDays: c.scheduleImpactDays,
    }));
    return projectInsights(ps, rs, cs, now);
  };

  const rows: ProjectInsightRow[] = projects
    .map((p) => ({ id: p.id, name: p.name, status: p.status, insights: inputs(p.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { projects: rows, overall: inputs(null) };
}
export type DeliveryInsights = Awaited<ReturnType<typeof getDeliveryInsights>>;
