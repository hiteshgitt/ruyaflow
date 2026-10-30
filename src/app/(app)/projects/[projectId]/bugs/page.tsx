import { ChartColumn, ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { BugSheet } from "@/features/bugs/bug-sheet";
import { isInternal } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { listDefects } from "@/server/services/defects";
import { getProject, listPages } from "@/server/services/pages";
import { ownerCandidates } from "@/server/services/projects";

export const metadata: Metadata = { title: "Bug sheet · RuyaFlow" };

export default function BugsPage({ params }: PageProps<"/projects/[projectId]/bugs">) {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Bugs params={params} />
      </Suspense>
    </div>
  );
}

async function Bugs({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  const [project, sheet, pages, people] = await Promise.all([
    getProject(ctx, projectId),
    listDefects(ctx, projectId),
    listPages(ctx, projectId),
    ownerCandidates(ctx, projectId),
  ]);
  return (
    <>
      <Link
        href={`/projects/${projectId}`}
        className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-4" />
        {project.name}
      </Link>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-extrabold tracking-tight">Bug sheet</h1>
        {isInternal(ctx) && (
          <Link
            href={`/projects/${projectId}/bugs/report`}
            className="inline-flex items-center gap-1.5 rounded-full border bg-surface px-3 py-1.5 text-sm font-semibold hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
          >
            <ChartColumn aria-hidden className="size-4" />
            QA &amp; developer report
          </Link>
        )}
      </div>
      <p className="mt-1 text-sm text-ink-muted">
        QA reports bugs here, developers fix them, QA retests and closes them. Critical and major
        bugs block QA sign-off.
      </p>
      <BugSheet
        sheet={sheet}
        pages={pages.map((p) => ({ id: p.id, key: p.key, name: p.name }))}
        people={people.map((p) => ({ id: p.id, name: p.name }))}
      />
    </>
  );
}
