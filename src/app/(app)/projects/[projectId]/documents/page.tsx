import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { DocumentsView } from "@/features/documents/documents-view";
import { can, isInternal } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { projectCtx } from "@/server/services/access";
import { listDocumentLinks, listProjectDocuments } from "@/server/services/documents";
import { getProject } from "@/server/services/pages";

export const metadata: Metadata = { title: "Documents · RuyaFlow" };

export default function ProjectDocumentsPage({
  params,
}: PageProps<"/projects/[projectId]/documents">) {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Documents params={params} />
      </Suspense>
    </div>
  );
}

async function Documents({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  const [project, scoped, files, links] = await Promise.all([
    getProject(ctx, projectId),
    projectCtx(ctx, projectId),
    listProjectDocuments(ctx, projectId),
    listDocumentLinks(ctx, projectId),
  ]);
  // Project documents are internal: clients and outside reviewers never get this page.
  if (!isInternal(scoped)) notFound();
  return (
    <>
      <Link
        href={`/projects/${projectId}`}
        className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-4" />
        {project.name}
      </Link>
      <h1 className="mt-2 text-xl font-extrabold tracking-tight">Documents</h1>
      <p className="mt-1 text-sm text-ink-muted">
        PRD, scope of work, minutes of meeting and other project material, by type. Visible to the
        internal team only, never to the client.
      </p>
      <DocumentsView
        projectId={projectId}
        files={files}
        links={links}
        canEdit={can(scoped, "document:write")}
      />
    </>
  );
}
