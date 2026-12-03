import "server-only";
import { type Column, and, asc, eq, inArray } from "drizzle-orm";
import type { GateEvidence } from "@/lib/gates";
import type { CheckInput, WorkItemInput } from "@/lib/readiness";
import type { Db, Tx } from "@/server/db";
import {
  approval,
  artifact,
  artifactVersion,
  blocker,
  checklistItem,
  defect,
  gateException,
  page,
  project,
  workItem,
  user,
  workItemSession,
} from "@/server/db/schema";
import type {
  ActivitySource,
  SessionEndReason,
  Stage,
  WorkItemType,
} from "@/server/db/schema/enums";

/** One Start→Pause stretch with its proof-of-work counters. */
export type SessionEvidence = {
  id: string;
  userId: string;
  userName: string | null;
  startedAt: Date;
  endedAt: Date | null;
  endReason: SessionEndReason | null;
  heartbeatCount: number;
  verifiedMs: number;
  activitySource: ActivitySource | null;
  originalEndedAt: Date | null;
  adjustedAt: Date | null;
  adjustReason: string | null;
  manual: boolean;
};

export type WorkItemEvidence = WorkItemInput & {
  id: string;
  type: WorkItemType;
  title: string;
  assigneeId: string | null;
  startedAt: Date | null;
  startedById: string | null;
  completedAt: Date | null;
  estimateMinutes: number | null;
  sessions: SessionEvidence[];
};

export type PageEvidence = GateEvidence & {
  workItems: WorkItemEvidence[];
  handoffChecks: CheckInput[];
  exceptions: { gate: Stage; scope: string[]; status: string; expiresAt: Date | null }[];
};

/** Loads everything gates and readiness need for a set of pages, in one round of queries. */
export async function loadEvidence(
  q: Db | Tx,
  organizationId: string,
  pageIds: string[],
): Promise<Map<string, PageEvidence>> {
  const out = new Map<string, PageEvidence>();
  if (pageIds.length === 0) return out;
  const org = (col: Column) => eq(col, organizationId);

  const [pages, items, checks, defects, approvals, artifacts, blockers, exceptions] =
    await Promise.all([
      q
        .select({ id: page.id, seoOwner: project.seoOwner })
        .from(page)
        .innerJoin(project, and(eq(project.id, page.projectId), org(project.organizationId)))
        .where(and(org(page.organizationId), inArray(page.id, pageIds))),
      q
        .select()
        .from(workItem)
        .where(and(org(workItem.organizationId), inArray(workItem.pageId, pageIds)))
        .orderBy(asc(workItem.createdAt)),
      q
        .select()
        .from(checklistItem)
        .where(and(org(checklistItem.organizationId), inArray(checklistItem.pageId, pageIds))),
      q
        .select()
        .from(defect)
        .where(and(org(defect.organizationId), inArray(defect.pageId, pageIds))),
      q
        .select()
        .from(approval)
        .where(and(org(approval.organizationId), inArray(approval.pageId, pageIds))),
      q
        .select({
          pageId: artifact.pageId,
          kind: artifact.kind,
          versionId: artifact.currentVersionId,
          url: artifactVersion.url,
        })
        .from(artifact)
        .leftJoin(
          artifactVersion,
          and(
            eq(artifactVersion.id, artifact.currentVersionId),
            eq(artifactVersion.organizationId, organizationId),
          ),
        )
        .where(and(org(artifact.organizationId), inArray(artifact.pageId, pageIds))),
      q
        .select()
        .from(blocker)
        .where(and(org(blocker.organizationId), inArray(blocker.pageId, pageIds))),
      q
        .select()
        .from(gateException)
        .where(and(org(gateException.organizationId), inArray(gateException.pageId, pageIds))),
    ]);

  const itemIds = items.map((i) => i.id);
  const sessions =
    itemIds.length === 0
      ? []
      : await q
          .select({
            workItemId: workItemSession.workItemId,
            id: workItemSession.id,
            userId: workItemSession.userId,
            userName: user.name,
            startedAt: workItemSession.startedAt,
            endedAt: workItemSession.endedAt,
            endReason: workItemSession.endReason,
            heartbeatCount: workItemSession.heartbeatCount,
            verifiedMs: workItemSession.verifiedMs,
            activitySource: workItemSession.activitySource,
            originalEndedAt: workItemSession.originalEndedAt,
            adjustedAt: workItemSession.adjustedAt,
            adjustReason: workItemSession.adjustReason,
            manual: workItemSession.manual,
          })
          .from(workItemSession)
          .leftJoin(user, eq(user.id, workItemSession.userId))
          .where(
            and(org(workItemSession.organizationId), inArray(workItemSession.workItemId, itemIds)),
          )
          .orderBy(asc(workItemSession.startedAt));

  const sessionsByItem = new Map<string, SessionEvidence[]>();
  for (const { workItemId, ...s } of sessions) {
    if (!workItemId) continue;
    const list = sessionsByItem.get(workItemId) ?? [];
    list.push(s);
    sessionsByItem.set(workItemId, list);
  }

  for (const p of pages) {
    const mine = <T extends { pageId: string }>(rows: T[]) => rows.filter((r) => r.pageId === p.id);
    const pageChecks = mine(checks);
    const pageArtifacts = mine(artifacts);
    const pageApprovals = mine(approvals);
    const current = (kind: string) => pageArtifacts.find((a) => a.kind === kind);
    const byScope = (scope: string) => pageApprovals.filter((a) => a.scope === scope);
    out.set(p.id, {
      designVersionId: current("design")?.versionId ?? null,
      designUrl: current("design")?.url ?? null,
      buildVersionId: current("build")?.versionId ?? null,
      buildUrl: current("build")?.url ?? null,
      designApprovals: byScope("design"),
      qaApprovals: byScope("qa"),
      internalApprovals: byScope("internal"),
      seoApprovals: byScope("seo"),
      seoOwner: p.seoOwner,
      seoChecks: pageChecks.filter((c) => c.kind === "seo"),
      handoffChecks: pageChecks.filter((c) => c.kind === "handoff"),
      qaChecks: pageChecks.filter((c) => c.kind === "qa"),
      defects: mine(defects),
      blockers: mine(blockers),
      workItems: mine(items).map((i) => ({
        ...i,
        sessions: sessionsByItem.get(i.id) ?? [],
      })),
      exceptions: mine(exceptions),
    });
  }
  return out;
}
