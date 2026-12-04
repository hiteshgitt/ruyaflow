import { getCtx } from "@/server/auth/session";
import { ForbiddenError } from "@/server/auth/permissions";
import { NotFoundError } from "@/server/services/errors";
import { exportProjectTime, parseExportQuery } from "@/server/services/time-export";

/** GET /projects/:id/time/export?view=sessions|pages|people&from=ISO&to=ISO → CSV download. */
export async function GET(
  request: Request,
  { params }: RouteContext<"/projects/[projectId]/time/export">,
) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  const q = parseExportQuery(new URL(request.url).searchParams);
  if (!q) return new Response("Invalid report options", { status: 400 });
  try {
    const csv = await exportProjectTime(ctx, projectId, q);
    return csvResponse(csv, `ruyaflow-time-${q.view}-${stamp()}.csv`);
  } catch (e) {
    if (e instanceof ForbiddenError) return new Response(e.message, { status: 403 });
    if (e instanceof NotFoundError) return new Response("Not found", { status: 404 });
    throw e;
  }
}

function stamp() {
  return new Date().toISOString().slice(0, 10);
}

function csvResponse(csv: string, filename: string) {
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
