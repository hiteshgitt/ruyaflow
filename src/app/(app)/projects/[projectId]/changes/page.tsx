import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ChangesView } from "@/features/changes/changes-view";
import { isInternal } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { projectCtx } from "@/server/services/access";
import { listChangeRequests } from "@/server/services/change-requests";
import { changeRequestDocuments } from "@/server/services/documents";
import { getProject } from "@/server/services/pages";

export const metadata: Metadata = { title: "Change requests · RuyaFlow" };

export default function ChangeRequestsPage({ params }: PageProps<"/projects/[projectId]/changes">) {
  return (
    <div className="flex w-full flex-1 flex-col px-4 py-6 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Changes params={params} />
      </Suspense>
    </div>
  );
}

async function Changes({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  const scoped = await projectCtx(ctx, projectId);
  // Change requests carry internal estimates and decisions: internal team only.
  if (!isInternal(scoped)) notFound();
  const [project, data, documents] = await Promise.all([
    getProject(ctx, projectId),
    listChangeRequests(ctx, projectId),
    changeRequestDocuments(ctx, projectId),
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
      <h1 className="mt-2 text-xl font-extrabold tracking-tight">Change requests</h1>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Changes asked for after the plan was agreed. Estimate the impact, let the PM authorize or
        reject it, and compare estimated with tracked hours for billing.
      </p>
      <ChangesView projectId={projectId} data={data} documents={documents} />
    </>
  );
}
