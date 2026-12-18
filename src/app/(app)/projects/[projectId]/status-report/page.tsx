import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays, isWeekStart, weekStartOf } from "@/lib/status-report";
import { PublishForm } from "@/features/status-report/publish-form";
import { ReportView, formatDay } from "@/features/status-report/report-view";
import { can, isInternal } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { projectCtx } from "@/server/services/access";
import { NotFoundError } from "@/server/services/errors";
import { getProject } from "@/server/services/pages";
import { listProjectMembers } from "@/server/services/projects";
import { listStatusReports, previewStatusReport } from "@/server/services/status-reports";

export const metadata: Metadata = { title: "Weekly status report · RuyaFlow" };

export default function StatusReportPage({
  params,
  searchParams,
}: PageProps<"/projects/[projectId]/status-report">) {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Report params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Report({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ projectId }, sp] = await Promise.all([params, searchParams]);
  const { ctx } = await getCtx();
  const scoped = await projectCtx(ctx, projectId).catch((e: unknown) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  if (!isInternal(scoped)) notFound();
  const thisWeek = weekStartOf(new Date());
  const asked = typeof sp.week === "string" ? sp.week : "";
  const week = isWeekStart(asked) && asked <= thisWeek ? asked : thisWeek;
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(thisWeek, -7 * i));
  const [project, report, published, members] = await Promise.all([
    getProject(ctx, projectId),
    previewStatusReport(ctx, projectId, week),
    listStatusReports(ctx, projectId),
    listProjectMembers(ctx, projectId),
  ]);
  const clientCount = members.members.filter((m) => m.role === "client_reviewer").length;
  const canPublish = can(scoped, "client:share");

  return (
    <>
      <Link
        href={`/projects/${projectId}`}
        className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-4" />
        {project.name}
      </Link>
      <h1 className="mt-2 text-xl font-extrabold tracking-tight">Weekly status report</h1>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Built from what was recorded this week. This is exactly what the client sees — no internal
        notes, bug details or names of who did what.
      </p>

      <nav aria-label="Week" className="mt-4">
        <ul className="flex flex-wrap gap-2">
          {weeks.map((w) => (
            <li key={w}>
              <Link
                href={`/projects/${projectId}/status-report?week=${w}`}
                aria-current={w === week ? "page" : undefined}
                className={`inline-flex rounded-full border px-3 py-1 text-[13px] font-semibold focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none ${w === week ? "bg-ink text-white" : "bg-surface hover:bg-surface-muted"}`}
              >
                {w === thisWeek ? "This week" : `w/c ${formatDay(w).slice(4)}`}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-6 rounded-2xl border bg-canvas p-5">
        <p className="mb-4 text-xs font-bold tracking-wide text-ink-muted uppercase">
          Preview · {project.clientName ?? project.name}
        </p>
        <ReportView r={report} note={null} />
      </div>

      <div className="mt-4">
        {canPublish ? (
          <PublishForm projectId={projectId} weekStart={week} clientCount={clientCount} />
        ) : (
          <p className="text-sm text-ink-muted">The BA or PM publishes reports to the client.</p>
        )}
      </div>

      <section aria-labelledby="published" className="mt-8">
        <h2 id="published" className="text-base font-bold">
          Published
        </h2>
        {published.length === 0 ? (
          <p className="mt-1 text-sm text-ink-muted">Nothing published yet.</p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y rounded-2xl border bg-surface text-sm">
            {published.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <Link
                  href={`/review/reports/${r.id}`}
                  className="font-semibold underline-offset-4 hover:underline"
                >
                  Week of {formatDay(r.weekStart)}
                </Link>
                <span className="text-ink-muted">
                  published {r.publishedAt.toLocaleDateString("en-GB")} by{" "}
                  {r.publishedBy ?? "a former member"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
