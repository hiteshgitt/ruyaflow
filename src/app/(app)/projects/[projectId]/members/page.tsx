import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProjectMembersView } from "@/features/projects/project-members-view";
import { getCtx } from "@/server/auth/session";
import { getProject } from "@/server/services/pages";
import { listProjectDocuments } from "@/server/services/documents";
import { getKickoff, listProjectMembers } from "@/server/services/projects";

export const metadata: Metadata = { title: "Plan & team · RuyaFlow" };

export default function ProjectMembersPage({ params }: PageProps<"/projects/[projectId]/members">) {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Members params={params} />
      </Suspense>
    </div>
  );
}

async function Members({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  const [project, data, documents, kickoff] = await Promise.all([
    getProject(ctx, projectId),
    listProjectMembers(ctx, projectId),
    listProjectDocuments(ctx, projectId),
    getKickoff(ctx, projectId),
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
      <h1 className="mt-2 text-xl font-extrabold tracking-tight">Plan &amp; team</h1>
      <p className="mt-1 text-sm text-ink-muted">
        Start here: the BA adds the sitemap pages, uploads the PRD, scope of work and plan under
        Documents, and records the client&apos;s approval of the plan, the PM names the team leads,
        then leads assign the designer and developer page by page from the register.
      </p>
      <ProjectMembersView
        projectId={projectId}
        seoOwner={project.seoOwner}
        data={data}
        documents={documents}
        kickoff={kickoff}
      />
    </>
  );
}
