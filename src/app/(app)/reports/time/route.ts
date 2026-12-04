import { getCtx } from "@/server/auth/session";
import { ForbiddenError } from "@/server/auth/permissions";
import { exportAllTime, parseExportQuery } from "@/server/services/time-export";

/** GET /reports/time?view=sessions|pages|people&from=ISO&to=ISO → CSV across all projects. */
export async function GET(request: Request) {
  const { ctx } = await getCtx();
  const q = parseExportQuery(new URL(request.url).searchParams);
  if (!q) return new Response("Invalid report options", { status: 400 });
  try {
    const csv = await exportAllTime(ctx, q);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ruyaflow-time-all-projects-${q.view}-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof ForbiddenError) return new Response(e.message, { status: 403 });
    throw e;
  }
}
