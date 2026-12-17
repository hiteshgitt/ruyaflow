import { CR_SOURCE_LABEL, CR_TYPE_LABEL, crChip } from "@/lib/change-requests";
import { toCsv } from "@/lib/time-report";
import { getCtx } from "@/server/auth/session";
import { ForbiddenError } from "@/server/auth/permissions";
import { listChangeRequests } from "@/server/services/change-requests";
import { NotFoundError } from "@/server/services/errors";

const hours = (min: number | null) => (min === null ? null : Math.round((min / 60) * 100) / 100);

/** GET /projects/:id/changes/export → every change request with estimate vs actual hours. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/projects/[projectId]/changes/export">,
) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  try {
    const { rows } = await listChangeRequests(ctx, projectId);
    const csv = toCsv(
      [
        "Key",
        "Title",
        "Type",
        "Source",
        "Requested by",
        "Pages",
        "Status",
        "Billable",
        "Estimate (h)",
        "Actual (h)",
        "Verified by activity (h)",
        "Schedule impact (days)",
        "Tasks done",
        "Tasks total",
        "Logged",
        "Decided",
        "Decided by",
        "Decision reason",
      ],
      rows.map((r) => [
        r.key,
        r.title,
        CR_TYPE_LABEL[r.type],
        CR_SOURCE_LABEL[r.source],
        r.requestedByName,
        r.pages.map((p) => p.key).join(" "),
        crChip(r).label,
        r.billable,
        hours(r.estimateMinutes),
        hours(r.actualMinutes),
        hours(r.verifiedMinutes),
        r.scheduleImpactDays,
        r.tasks.done,
        r.tasks.total,
        r.createdAt.toISOString().slice(0, 10),
        r.decidedAt ? r.decidedAt.toISOString().slice(0, 10) : null,
        r.decidedBy,
        r.decisionReason,
      ]),
    );
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ruyaflow-change-requests-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof ForbiddenError) return new Response(e.message, { status: 403 });
    if (e instanceof NotFoundError) return new Response("Not found", { status: 404 });
    throw e;
  }
}
