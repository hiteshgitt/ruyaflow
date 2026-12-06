import "server-only";
import { z } from "zod";
import { type ReportView, timeReportCsv } from "@/lib/time-report";
import { type Ctx, ForbiddenError } from "@/server/auth/permissions";
import { listImportedTimeRows } from "./past-import";
import { canSeeTeamTime, listTimeSessions, teamTimeProjects } from "./team-time";

const query = z.object({
  view: z.enum(["sessions", "pages", "people"]).default("sessions"),
  // ISO instants from the browser (its own midnight), so ranges follow the viewer's time zone.
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

export function parseExportQuery(params: URLSearchParams) {
  const r = query.safeParse({
    view: params.get("view") ?? undefined,
    from: params.get("from") || undefined,
    to: params.get("to") || undefined,
  });
  if (!r.success) return null;
  return {
    view: r.data.view as ReportView,
    from: r.data.from ? new Date(r.data.from) : null,
    to: r.data.to ? new Date(r.data.to) : null,
  };
}

/** CSV of one project's time. Team-time viewers only (PM, BA, leads, admins). */
export async function exportProjectTime(
  ctx: Ctx,
  projectId: string,
  q: NonNullable<ReturnType<typeof parseExportQuery>>,
) {
  if (!(await canSeeTeamTime(ctx, projectId)))
    throw new ForbiddenError("project:manage", "Only PMs, BAs and team leads can export team time");
  const [rows, imported] = await Promise.all([
    listTimeSessions(ctx, [projectId], q),
    listImportedTimeRows(ctx, [projectId], q),
  ]);
  return timeReportCsv(q.view, rows, imported);
}

/** CSV across every project whose team time the caller may see. */
export async function exportAllTime(ctx: Ctx, q: NonNullable<ReturnType<typeof parseExportQuery>>) {
  const projects = await teamTimeProjects(ctx);
  if (projects.length === 0)
    throw new ForbiddenError("project:manage", "Only PMs, BAs and team leads can export team time");
  const ids = projects.map((p) => p.id);
  const [rows, imported] = await Promise.all([
    listTimeSessions(ctx, ids, q),
    listImportedTimeRows(ctx, ids, q),
  ]);
  return timeReportCsv(q.view, rows, imported);
}
