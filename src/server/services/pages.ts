import "server-only";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import {
  type ChecklistProgress,
  DEFAULT_QA_CHECKS,
  DEFAULT_SEO_CHECKS,
  checklistProgress,
} from "@/lib/checklists";
import { releaseReadiness, type ReleaseReadiness } from "@/lib/gates";
import { nextSteps } from "@/lib/workflow";
import {
  type ApprovalStatus,
  type ImplementationProgress,
  type QaStatus,
  type TestResult,
  type VerificationCoverage,
  OPEN_DEFECT,
  approvalStatus,
  implementationProgress,
  openMandatoryBlockers,
  qaStatus,
  testResult,
  verificationCoverage,
} from "@/lib/readiness";
import { type Ctx, can, isInternal } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  auditEvent,
  checklistItem,
  comment,
  defect,
  page,
  project,
  user,
} from "@/server/db/schema";
import { APPROVAL_SCOPES, STAGES, type SeoOwner, type Stage } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { NotFoundError } from "./errors";
import { ownerCandidates } from "./projects";
import { assignableSlots, slotCandidates } from "./assignments";
import { getStageWork } from "./timers";
import { PAGE_ROLE_SLOTS, type PageRoleSlot } from "@/lib/team";
import { extrasByPage } from "./page-team";
import { type PageEvidence, loadEvidence } from "./evidence";

/** Client reviewers only see pages that have reached their review scope. */
const CLIENT_VISIBLE_FROM: Stage = "done";

export type Measures = {
  implementation: ImplementationProgress;
  verification: VerificationCoverage;
  tests: TestResult;
  qa: QaStatus;
  designApproval: ApprovalStatus;
  qaSignoff: ApprovalStatus;
  internalSignoff: ApprovalStatus;
  qaChecklist: ChecklistProgress & { complete: boolean };
  seo: {
    owner: SeoOwner;
    checklist: ChecklistProgress & { complete: boolean };
    signoff: ApprovalStatus;
  };
  openBlockers: number;
  release: ReleaseReadiness;
};

function measures(stage: Stage, e: PageEvidence, now: Date): Measures {
  const qaRun = e.qaChecks.some((c) => c.status === "passed" || c.status === "failed");
  return {
    implementation: implementationProgress(e.workItems, now),
    verification: verificationCoverage(e.qaChecks, now),
    tests: testResult(e.qaChecks, now),
    qa: qaStatus(e.defects, qaRun, now),
    designApproval: approvalStatus(e.designApprovals, e.designVersionId, now),
    qaSignoff: approvalStatus(e.qaApprovals, e.buildVersionId, now),
    internalSignoff: approvalStatus(e.internalApprovals, e.buildVersionId, now),
    qaChecklist: checklistProgress(e.qaChecks),
    seo: {
      owner: e.seoOwner,
      checklist: checklistProgress(e.seoChecks),
      signoff: approvalStatus(e.seoApprovals, e.buildVersionId, now),
    },
    openBlockers: openMandatoryBlockers(e.blockers).length,
    release: releaseReadiness(stage, e, now),
  };
}

const owner = { id: user.id, name: user.name, image: user.image };

const CHECK_ORDER: readonly string[] = [...DEFAULT_QA_CHECKS, ...DEFAULT_SEO_CHECKS];
const checkRank = (label: string) => {
  const i = CHECK_ORDER.indexOf(label);
  return i === -1 ? CHECK_ORDER.length : i;
};

/** QA and SEO checklist rows for the panel, in the standard order, with who checked them. */
async function pageChecklists(ctx: Ctx, pageId: string) {
  const rows = await db
    .select({
      id: checklistItem.id,
      kind: checklistItem.kind,
      label: checklistItem.label,
      mandatory: checklistItem.mandatory,
      status: checklistItem.status,
      note: checklistItem.note,
      evidenceUrl: checklistItem.evidenceUrl,
      checkedAt: checklistItem.checkedAt,
      checkedBy: user.name,
    })
    .from(checklistItem)
    .leftJoin(user, eq(user.id, checklistItem.checkedById))
    .where(
      and(
        eq(checklistItem.organizationId, ctx.organizationId),
        eq(checklistItem.pageId, pageId),
        inArray(checklistItem.kind, ["qa", "seo"]),
      ),
    )
    .orderBy(asc(checklistItem.createdAt));
  rows.sort((a, b) => checkRank(a.label) - checkRank(b.label));
  return { qa: rows.filter((r) => r.kind === "qa"), seo: rows.filter((r) => r.kind === "seo") };
}
export type ChecklistRow = Awaited<ReturnType<typeof pageChecklists>>["qa"][number];

async function pageRows(ctx: Ctx, where: ReturnType<typeof and>) {
  return db
    .select({
      id: page.id,
      projectId: page.projectId,
      key: page.key,
      name: page.name,
      path: page.path,
      section: page.section,
      priority: page.priority,
      stage: page.stage,
      nextAction: page.nextAction,
      dueDate: page.dueDate,
      acceptanceCriteria: page.acceptanceCriteria,
      updatedAt: page.updatedAt,
      importedAt: page.importedAt,
      finishedOn: page.finishedOn,
      designerId: page.designerId,
      developerId: page.developerId,
      qaId: page.qaId,
      seoId: page.seoId,
      owner,
    })
    .from(page)
    .leftJoin(user, eq(user.id, page.ownerId))
    .where(and(eq(page.organizationId, ctx.organizationId), where))
    .orderBy(asc(page.key));
}

/** Splits the per-discipline assignee ids off a page row. */
function splitAssigned<
  T extends {
    designerId: string | null;
    developerId: string | null;
    qaId: string | null;
    seoId: string | null;
  },
>(r: T) {
  const { designerId, developerId, qaId, seoId, ...rest } = r;
  return { rest, assigned: { designer: designerId, developer: developerId, qa: qaId, seo: seoId } };
}

export async function listPages(ctx: Ctx, projectId: string) {
  const scoped = await projectCtx(ctx, projectId);
  const clientOnly = !isInternal(scoped);
  const visibleStages = STAGES.slice(STAGES.indexOf(CLIENT_VISIBLE_FROM));
  const rows = await pageRows(
    scoped,
    and(eq(page.projectId, projectId), clientOnly ? inArray(page.stage, visibleStages) : undefined),
  );
  const evidence = await loadEvidence(
    db,
    ctx.organizationId,
    rows.map((r) => r.id),
  );
  const now = new Date();
  const extras = clientOnly
    ? new Map()
    : await extrasByPage(
        db,
        ctx.organizationId,
        rows.map((r) => r.id),
      );
  return rows.flatMap((r) => {
    const e = evidence.get(r.id);
    if (!e) return [];
    const { rest, assigned } = splitAssigned(r);
    const also: Partial<Record<PageRoleSlot, string[]>> = extras.get(r.id) ?? {};
    return [
      {
        ...rest,
        owner: r.owner?.id ? r.owner : null,
        // Who holds each discipline on the page (ids only), for "Your work". Internal only.
        assigned: clientOnly ? null : assigned,
        // People added beside the main holder, per slot (ids only). Internal only.
        alsoAssigned: clientOnly ? null : also,
        designUrl: e.designUrl,
        buildUrl: e.buildUrl,
        nextSteps: clientOnly ? [] : nextSteps(r.stage, e),
        measures: measures(r.stage, e, now),
      },
    ];
  });
}
export type RegisterRow = Awaited<ReturnType<typeof listPages>>[number];

export async function getProject(ctx: Ctx, projectId: string) {
  await projectCtx(ctx, projectId);
  const p = await db.query.project.findFirst({
    where: and(eq(project.id, projectId), eq(project.organizationId, ctx.organizationId)),
  });
  if (!p) throw new NotFoundError("Project");
  return p;
}

export async function listProjects(ctx: Ctx) {
  const rows = await db
    .select({
      id: project.id,
      name: project.name,
      clientName: project.clientName,
      category: project.category,
      status: project.status,
      importSource: project.importSource,
    })
    .from(project)
    .where(eq(project.organizationId, ctx.organizationId))
    .orderBy(desc(project.updatedAt));
  if (ctx.role === "org_admin" || ctx.role === "project_manager") return rows;
  const mine = await db.query.projectMember.findMany({
    columns: { projectId: true },
    where: (m, { and: a, eq: e }) =>
      a(e(m.organizationId, ctx.organizationId), e(m.userId, ctx.userId)),
  });
  const ids = new Set(mine.map((m) => m.projectId));
  return rows.filter((r) => ids.has(r.id));
}

export type ProjectSummary = Awaited<ReturnType<typeof listProjects>>[number] & {
  stages: Record<Stage, number>;
  pageCount: number;
  /** Null for people who can't see the bug sheet (clients); never 0-by-default. */
  openBugs: { total: number; severe: number } | null;
};

/** Projects home: stage spread and open bugs per project, from the caller's visible projects. */
export async function listProjectSummaries(ctx: Ctx): Promise<ProjectSummary[]> {
  const projects = await listProjects(ctx);
  if (projects.length === 0) return [];
  const ids = projects.map((p) => p.id);
  const internal = isInternal(ctx);
  const [stageRows, bugRows] = await Promise.all([
    db
      .select({ projectId: page.projectId, stage: page.stage, n: count() })
      .from(page)
      .where(and(eq(page.organizationId, ctx.organizationId), inArray(page.projectId, ids)))
      .groupBy(page.projectId, page.stage),
    internal
      ? db
          .select({ projectId: page.projectId, severity: defect.severity, n: count() })
          .from(defect)
          .innerJoin(page, eq(page.id, defect.pageId))
          .where(
            and(
              eq(defect.organizationId, ctx.organizationId),
              inArray(page.projectId, ids),
              inArray(defect.status, [...OPEN_DEFECT]),
            ),
          )
          .groupBy(page.projectId, defect.severity)
      : Promise.resolve([]),
  ]);
  return projects.map((p) => {
    const stages = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
    for (const r of stageRows) if (r.projectId === p.id) stages[r.stage] = r.n;
    const bugs = bugRows.filter((r) => r.projectId === p.id);
    return {
      ...p,
      stages,
      pageCount: Object.values(stages).reduce((a, b) => a + b, 0),
      openBugs: internal
        ? {
            total: bugs.reduce((a, r) => a + r.n, 0),
            severe: bugs
              .filter((r) => r.severity === "critical" || r.severity === "major")
              .reduce((a, r) => a + r.n, 0),
          }
        : null,
    };
  });
}

export async function getPageDetail(ctx: Ctx, pageId: string) {
  const head = await db.query.page.findFirst({
    columns: {
      projectId: true,
      stage: true,
      designerId: true,
      developerId: true,
      qaId: true,
      seoId: true,
    },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!head) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, head.projectId);
  const internal = isInternal(scoped);
  if (!internal && STAGES.indexOf(head.stage) < STAGES.indexOf(CLIENT_VISIBLE_FROM))
    throw new NotFoundError("Page");

  const assign = can(scoped, "project:manage");
  const [rows, evidence, comments, activity, owners, checklists, teamCandidates, assignSlots] =
    await Promise.all([
      pageRows(scoped, eq(page.id, pageId)),
      loadEvidence(db, ctx.organizationId, [pageId]),
      db
        .select({
          id: comment.id,
          body: comment.body,
          visibility: comment.visibility,
          createdAt: comment.createdAt,
          author: owner,
        })
        .from(comment)
        .innerJoin(user, eq(user.id, comment.authorId))
        .where(
          and(
            eq(comment.organizationId, ctx.organizationId),
            eq(comment.pageId, pageId),
            internal ? undefined : eq(comment.visibility, "client"),
          ),
        )
        .orderBy(asc(comment.createdAt)),
      can(scoped, "audit:read")
        ? db
            .select({
              id: auditEvent.id,
              actorType: auditEvent.actorType,
              actorName: user.name,
              action: auditEvent.action,
              entity: auditEvent.entity,
              before: auditEvent.before,
              after: auditEvent.after,
              reason: auditEvent.reason,
              createdAt: auditEvent.createdAt,
            })
            .from(auditEvent)
            .leftJoin(user, eq(user.id, auditEvent.actorId))
            .where(
              and(eq(auditEvent.organizationId, ctx.organizationId), eq(auditEvent.pageId, pageId)),
            )
            .orderBy(desc(auditEvent.createdAt))
            .limit(100)
        : Promise.resolve([]),
      assign ? ownerCandidates(ctx, head.projectId) : Promise.resolve([]),
      internal ? pageChecklists(ctx, pageId) : Promise.resolve({ qa: [], seo: [] }),
      internal ? slotCandidates(ctx, head.projectId) : null,
      internal
        ? assignableSlots(ctx, scoped, head.projectId)
        : Promise.resolve([] as PageRoleSlot[]),
    ]);
  // Stage work timer (design / build / testing / review) — internal only.
  const stageWork = internal ? await getStageWork(ctx, scoped, pageId) : null;
  const row = rows[0];
  const e = evidence.get(pageId);
  if (!row || !e) throw new NotFoundError("Page");
  const now = new Date();
  const people = teamCandidates ? Object.values(teamCandidates).flat() : [];
  const assigned = {
    designer: head.designerId,
    developer: head.developerId,
    qa: head.qaId,
    seo: head.seoId,
  };
  // Who is on each discipline for this page; someone who has since left the project shows by id only.
  const extras = internal
    ? ((await extrasByPage(db, ctx.organizationId, [pageId])).get(pageId) ?? {})
    : {};
  // Extra people beside the main holder (e.g. a second developer), with names.
  const alsoOnPage = internal
    ? (Object.fromEntries(
        PAGE_ROLE_SLOTS.map((s) => [
          s,
          (extras[s] ?? []).map((id) => {
            const p = people.find((c) => c.id === id);
            return { id, name: p?.name ?? "Former member", image: p?.image ?? null };
          }),
        ]),
      ) as Record<PageRoleSlot, { id: string; name: string; image: string | null }[]>)
    : null;
  const team = internal
    ? (Object.fromEntries(
        PAGE_ROLE_SLOTS.map((s) => {
          const id = assigned[s];
          const p = id ? people.find((c) => c.id === id) : undefined;
          return [s, id ? { id, name: p?.name ?? "Former member", image: p?.image ?? null } : null];
        }),
      ) as Record<PageRoleSlot, { id: string; name: string; image: string | null } | null>)
    : null;
  const { rest: pageRow } = splitAssigned(row);
  return {
    page: {
      ...pageRow,
      owner: pageRow.owner?.id ? pageRow.owner : null,
      designUrl: e.designUrl,
      buildUrl: e.buildUrl,
    },
    measures: measures(row.stage, e, now),
    /** The viewer, so the panel can offer corrections on their own task sessions only. */
    viewerId: ctx.userId,
    stageWork,
    nextSteps: internal ? nextSteps(row.stage, e) : [],
    // Internal working evidence (defects, blockers, exceptions, checklists) stays internal.
    evidence: internal ? e : null,
    checklists,
    comments,
    activity,
    owners,
    team,
    alsoOnPage,
    teamCandidates,
    can: {
      assign,
      assignSlots,
      transition: can(scoped, "page:transition"),
      requestException: can(scoped, "exception:request"),
      editDesignLink: can(scoped, "artifact:design"),
      editBuildLink: can(scoped, "artifact:build"),
      workItems: can(scoped, "checklist:implementation"),
      reportBug: can(scoped, "defect:write"),
      triageBug: can(scoped, "defect:triage"),
      qaChecklist: can(scoped, "checklist:qa"),
      seoChecklist: can(scoped, "checklist:seo") && e.seoOwner !== "not_in_scope",
      approve: APPROVAL_SCOPES.filter((s) => can(scoped, `approval:${s}`)),
    },
  };
}
export type PageDetail = Awaited<ReturnType<typeof getPageDetail>>;
