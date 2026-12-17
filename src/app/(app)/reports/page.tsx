import { Bug, ChevronRight, Clock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ExportTimeControls } from "@/features/time/export-controls";
import { isInternal } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { listProjectSummaries } from "@/server/services/pages";
import { teamTimeProjects } from "@/server/services/team-time";

export const metadata: Metadata = { title: "Reports · RuyaFlow" };

export default function ReportsPage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Reports />
      </Suspense>
    </div>
  );
}

async function Reports() {
  const { ctx } = await getCtx();
  const [projects, timeProjects] = await Promise.all([
    listProjectSummaries(ctx),
    teamTimeProjects(ctx),
  ]);
  const withTime = new Set(timeProjects.map((p) => p.id));
  const bugReports = isInternal(ctx);
  const rows = projects.filter((p) => withTime.has(p.id) || bugReports);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Reports</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Time spent and bug reliability, per project or across all of them.
        </p>
      </div>

      {timeProjects.length > 0 && (
        <Link
          href="/reports/delivery"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-surface px-5 py-4 hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
        >
          <span>
            <span className="block text-base font-bold">Delivery insights</span>
            <span className="block text-sm text-ink-muted">
              Cycle time, where pages wait, rework, first-pass QA, client decision time and change
              requests — across all your projects.
            </span>
          </span>
          <ChevronRight aria-hidden className="size-5 text-ink-muted" />
        </Link>
      )}

      {timeProjects.length > 0 && (
        <ExportTimeControls
          baseHref="/reports/time"
          title="Time across projects"
          scopeLabel={
            timeProjects.length === 1
              ? (timeProjects[0]?.name ?? "1 project")
              : `All ${timeProjects.length} projects you lead or manage`
          }
        />
      )}

      {rows.length === 0 ? (
        <p className="rounded-2xl border-2 border-dashed px-6 py-12 text-center text-sm text-ink-muted">
          Reports are for project managers, business analysts and team leads. Your own time is on
          each page you work on.
        </p>
      ) : (
        <section aria-labelledby="per-project">
          <h2 id="per-project" className="text-base font-bold">
            Per project
          </h2>
          <ul className="mt-3 flex flex-col divide-y rounded-2xl border bg-surface">
            {rows.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{p.name}</p>
                  <p className="text-xs text-ink-muted tabular-nums">
                    {p.pageCount} {p.pageCount === 1 ? "page" : "pages"}
                    {p.stages.done > 0 ? ` · ${p.stages.done} done` : ""}
                  </p>
                </div>
                {withTime.has(p.id) && (
                  <ReportLink href={`/projects/${p.id}/time`} icon={<Clock className="size-4" />}>
                    Time on pages
                  </ReportLink>
                )}
                {bugReports && (
                  <ReportLink
                    href={`/projects/${p.id}/bugs/report`}
                    icon={<Bug className="size-4" />}
                  >
                    Bug reliability
                  </ReportLink>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ReportLink({
  href,
  icon,
  children,
}: {
  href: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-surface px-3 text-sm font-semibold hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
    >
      <span aria-hidden>{icon}</span>
      {children}
      <ChevronRight aria-hidden className="size-3.5 text-ink-muted" />
    </Link>
  );
}
