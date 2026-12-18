import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PrintButton } from "@/features/status-report/print-button";
import { ReportView } from "@/features/status-report/report-view";
import { getCtx } from "@/server/auth/session";
import { NotFoundError } from "@/server/services/errors";
import { getStatusReport } from "@/server/services/status-reports";

export const metadata: Metadata = { title: "Weekly update · RuyaFlow" };

export default function PublishedReportPage({ params }: PageProps<"/review/reports/[reportId]">) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 print:max-w-none print:p-0">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Published params={params} />
      </Suspense>
    </div>
  );
}

async function Published({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  const { ctx } = await getCtx();
  let r;
  try {
    r = await getStatusReport(ctx, reportId);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  return (
    <>
      <Link
        href={r.internal ? `/projects/${r.projectId}/status-report` : "/review"}
        className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink print:hidden"
      >
        <ChevronLeft aria-hidden className="size-4" />
        {r.internal ? "Status reports" : "Back"}
      </Link>
      <div className="mt-2 mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight">Weekly update: {r.projectName}</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Published {r.publishedAt.toLocaleDateString("en-GB")}
            {r.publishedBy ? ` by ${r.publishedBy}` : ""}
          </p>
        </div>
        <PrintButton />
      </div>
      <ReportView r={r.report} note={r.note} />
    </>
  );
}
