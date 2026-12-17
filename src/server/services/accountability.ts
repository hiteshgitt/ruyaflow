import "server-only";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { type Accountability, buildAccountability } from "@/lib/accountability";
import { type Ctx, ForbiddenError, isInternal } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { defect, page, projectMember, user, workItem } from "@/server/db/schema";
import { projectCtx } from "./access";
import { listPages } from "./pages";
import { canSeeTeamTime, listWorkingNow } from "./team-time";

/**
 * Who owes what on a project, for the whole internal team. Running timers are included only for
 * people who may see team time (PM, BA, leads).
 */
export async function getProjectAccountability(
  ctx: Ctx,
  projectId: string,
  now = new Date(),
): Promise<Accountability & { showsTimers: boolean; asOf: Date }> {
  const scoped = await projectCtx(ctx, projectId);
  if (!isInternal(scoped))
    throw new ForbiddenError("comment:internal", "The team view is for the internal team");
  const org = ctx.organizationId;
  const showsTimers = await canSeeTeamTime(ctx, projectId);

  const [rows, members, bugs, tasks, working] = await Promise.all([
    listPages(ctx, projectId),
    db
      .select({
        userId: projectMember.userId,
        role: projectMember.role,
        isLead: projectMember.isLead,
        name: user.name,
      })
      .from(projectMember)
      .innerJoin(user, eq(user.id, projectMember.userId))
      .where(and(eq(projectMember.organizationId, org), eq(projectMember.projectId, projectId))),
    db
      .select({
        key: defect.key,
        title: defect.title,
        severity: defect.severity,
        status: defect.status,
        assigneeId: defect.assigneeId,
        pageId: defect.pageId,
      })
      .from(defect)
      .innerJoin(page, eq(page.id, defect.pageId))
      .where(
        and(
          eq(defect.organizationId, org),
          eq(page.projectId, projectId),
          inArray(defect.status, ["open", "in_progress", "reopened", "fixed", "retest"]),
        ),
      ),
    db
      .select({ title: workItem.title, assigneeId: workItem.assigneeId, pageId: workItem.pageId })
      .from(workItem)
      .innerJoin(page, eq(page.id, workItem.pageId))
      .where(
        and(
          eq(workItem.organizationId, org),
          eq(page.projectId, projectId),
          eq(workItem.done, false),
          eq(workItem.excluded, false),
          isNotNull(workItem.assigneeId),
        ),
      ),
    showsTimers ? listWorkingNow(ctx, projectId, now) : Promise.resolve([]),
  ]);

  const acc = buildAccountability({
    pages: rows.map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      stage: r.stage,
      dueDate: r.dueDate,
      ownerId: r.owner?.id ?? null,
      designerId: r.assigned?.designer ?? null,
      developerId: r.assigned?.developer ?? null,
      qaId: r.assigned?.qa ?? null,
      seoId: r.assigned?.seo ?? null,
      nextSteps: r.nextSteps,
    })),
    members,
    bugs,
    tasks,
    working: working.map((w) => ({
      userId: w.userId,
      pageId: w.pageId,
      item: w.item,
      state: w.state,
    })),
    today: now.toISOString().slice(0, 10),
  });
  return { ...acc, showsTimers, asOf: now };
}
