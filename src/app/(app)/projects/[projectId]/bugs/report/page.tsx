import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { type Ratio, buildBugReport, formatHours, formatRatio } from "@/lib/bug-report";
import { getCtx } from "@/server/auth/session";
import { isInternal } from "@/server/auth/permissions";
import { getBugReportData } from "@/server/services/defects";
import { getProject } from "@/server/services/pages";
import { ownerCandidates } from "@/server/services/projects";

export const metadata: Metadata = { title: "Bug report · RuyaFlow" };

export default function BugReportPage({ params }: PageProps<"/projects/[projectId]/bugs/report">) {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Report params={params} />
      </Suspense>
    </div>
  );
}

async function Report({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  const project = await getProject(ctx, projectId);

  const back = (
    <Link
      href={`/projects/${projectId}/bugs`}
      className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink"
    >
      <ChevronLeft aria-hidden className="size-4" />
      {project.name} · Bug sheet
    </Link>
  );
  if (!isInternal(ctx)) {
    return (
      <>
        {back}
        <p className="mt-4 text-sm text-ink-muted">
          The bug report is only visible to the agency team.
        </p>
      </>
    );
  }

  const [{ bugs, events }, people] = await Promise.all([
    getBugReportData(ctx, projectId),
    ownerCandidates(ctx, projectId),
  ]);
  const report = buildBugReport(bugs, events);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const name = (id: string) => names.get(id) ?? "Former member";
  const t = report.totals;

  return (
    <>
      {back}
      <h1 className="mt-2 text-xl font-extrabold tracking-tight">
        Bug report: QA and developer reliability
      </h1>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Worked out only from the bug sheet and its audit log (who changed which status and when).
        Every rate shows its count, e.g. “1 of 4”. When there is nothing to measure yet it says “Not
        enough data”, not 0.
      </p>

      <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="Bugs filed" value={t.bugs} />
        <Tile label="Open" value={t.open} />
        <Tile label="Blocking open (critical/major)" value={t.blockingOpen} />
        <Tile label="Fixed, waiting for retest" value={t.awaitingRetest} />
        <Tile label="Closed (verified)" value={t.closed} />
        <Tile label="Won't fix" value={t.wontFix} />
      </dl>

      <section aria-labelledby="dev-h" className="mt-8">
        <h2 id="dev-h" className="text-base font-bold">
          Developers
        </h2>
        <p className="text-[13px] text-ink-muted">
          “Reopened after fix” = fixes QA sent back. Lower is better. Time to fix runs from opened
          (or reopened) to marked fixed.
        </p>
        <Table
          empty="No bugs have been assigned to a developer yet."
          head={[
            "Developer",
            "Assigned now",
            "Still to fix",
            "Fixes made",
            "Reopened after fix",
            "Avg time to fix",
          ]}
          rows={report.developers.map((d) => [
            name(d.userId),
            d.assignedNow,
            d.stillToFix,
            d.fixed,
            <RatioCell key="r" r={d.reopenedAfterFix} />,
            formatHours(d.avgHoursToFix),
          ])}
        />
      </section>

      <section aria-labelledby="qa-h" className="mt-8">
        <h2 id="qa-h" className="text-base font-bold">
          QA
        </h2>
        <p className="text-[13px] text-ink-muted">
          “Sent back” = fixes QA reopened because they didn’t work. Time to retest runs from marked
          fixed to QA closing or reopening it.
        </p>
        <Table
          empty="No bugs have been reported yet."
          head={[
            "Tester",
            "Reported",
            "Of which blocking",
            "Verified & closed",
            "Sent back",
            "Won't fix",
            "Waiting for retest",
            "Avg time to retest",
          ]}
          rows={report.qa.map((q) => [
            name(q.userId),
            q.reported,
            q.reportedBlocking,
            q.verifiedClosed,
            q.sentBack,
            q.wontFix,
            q.awaitingRetest,
            formatHours(q.avgHoursToRetest),
          ])}
        />
      </section>
    </>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border bg-surface p-4">
      <dt className="text-xs font-semibold text-ink-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-extrabold tabular-nums">{value}</dd>
    </div>
  );
}

function RatioCell({ r }: { r: Ratio }) {
  return <span className={r.value === null ? "text-ink-muted" : undefined}>{formatRatio(r)}</span>;
}

function Table({
  head,
  rows,
  empty,
}: {
  head: string[];
  rows: React.ReactNode[][];
  empty: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="mt-3 rounded-2xl border border-dashed bg-surface p-4 text-sm text-ink-muted">
        {empty}
      </p>
    );
  }
  return (
    <div className="mt-3 overflow-x-auto rounded-2xl border bg-surface">
      <table className="w-full text-[13px] tabular-nums">
        <thead className="bg-surface-muted text-left text-xs font-semibold text-ink-muted">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="px-3 py-2">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, i) => (
            <tr key={i} className="border-t">
              {cells.map((c, j) =>
                j === 0 ? (
                  <th key={j} scope="row" className="px-3 py-2 text-left font-semibold">
                    {c}
                  </th>
                ) : (
                  <td key={j} className="px-3 py-2">
                    {c}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
