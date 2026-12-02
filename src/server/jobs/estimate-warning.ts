import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { page, projectMember, workItem } from "@/server/db/schema";
import { notify } from "@/server/services/notifications";
import { ESTIMATE_WARNING_QUEUE, type EstimateWarningPayload, getBoss } from "./boss";

/** Register the worker that fires the estimate-minus-10m in-app notice. */
export async function registerEstimateWarningWorker() {
  const boss = await getBoss();
  if (!boss) return;
  await boss.work<EstimateWarningPayload>(ESTIMATE_WARNING_QUEUE, async ([job]) => {
    if (!job) return;
    await deliverEstimateWarning(job.data);
  });
}

export async function deliverEstimateWarning(data: EstimateWarningPayload) {
  const item = await db.query.workItem.findFirst({
    where: and(eq(workItem.id, data.workItemId), eq(workItem.organizationId, data.organizationId)),
  });
  if (!item || item.done || item.excluded) return;
  if (!item.estimateSetAt || item.estimateSetAt.toISOString() !== data.estimateSetAt) return;
  if (item.estimateWarningSentAt) return;

  const p = await db.query.page.findFirst({
    columns: { id: true, key: true, name: true, projectId: true },
    where: and(eq(page.id, item.pageId), eq(page.organizationId, data.organizationId)),
  });
  if (!p) return;

  const leads = await db
    .select({ userId: projectMember.userId })
    .from(projectMember)
    .where(
      and(
        eq(projectMember.organizationId, data.organizationId),
        eq(projectMember.projectId, p.projectId),
        eq(projectMember.role, "developer"),
        eq(projectMember.isLead, true),
      ),
    );

  const href = `/projects/${p.projectId}?page=${p.id}`;
  const title = `Estimate for “${item.title}” ends in about 10 minutes`;
  const body = `${p.key} ${p.name} — active time is approaching the estimate.`;

  await db.transaction(async (tx) => {
    await tx
      .update(workItem)
      .set({
        estimateWarningSentAt: new Date(),
        estimateWarningJobId: null,
        updatedAt: new Date(),
      })
      .where(and(eq(workItem.id, item.id), eq(workItem.organizationId, data.organizationId)));
    // System actor so both the worker and the lead get the notice.
    await notify(
      tx,
      { organizationId: data.organizationId, userId: "" },
      [data.userId, ...leads.map((l) => l.userId)],
      { kind: "work_item.estimate_warning", title, body, href },
    );
  });
}
