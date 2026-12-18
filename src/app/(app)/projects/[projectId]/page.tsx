import {
  Bug,
  ChevronLeft,
  CircleAlert,
  Clock,
  FileDiff,
  FileText,
  ListChecks,
  Newspaper,
  Users,
  Wallet,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LiveRefresh } from "@/components/live-refresh";
import { StatusChip } from "@/components/status-chip";
import { AddPagesDialog } from "@/features/projects/add-pages-dialog";
import { ProjectCategorySelect } from "@/features/projects/project-category-select";
import { PagePanel } from "@/features/register/page-panel";
import { RegisterTable } from "@/features/register/register-table";
import { YourWork } from "@/features/register/your-work";
import { DELIVERY_UNIT, PROJECT_CATEGORY_LABEL } from "@/lib/display";
import { can, isInternal } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { myProjectRole, projectCtx } from "@/server/services/access";
import { listDefects } from "@/server/services/defects";
import { getProject, listPages } from "@/server/services/pages";
import { canSeeTeamTime, listWorkingNow } from "@/server/services/team-time";

export const metadata: Metadata = { title: "Page register · RuyaFlow" };

export default function RegisterPage({ params }: PageProps<"/projects/[projectId]">) {
  return (
    <div className="flex w-full flex-1 flex-col px-4 py-6 sm:px-6">
      <Link
        href="/projects"
        className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Projects
      </Link>
      <Suspense fallback={<RegisterSkeleton />}>
        <Register params={params} />
      </Suspense>
    </div>
  );
}

async function Register({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  const [project, rows, scoped, teamTime] = await Promise.all([
    getProject(ctx, projectId),
    listPages(ctx, projectId),
    projectCtx(ctx, projectId),
    canSeeTeamTime(ctx, projectId),
  ]);
  const internal = isInternal(scoped);
  // Who is timing which page right now: PMs, BAs and team leads only.
  const working = teamTime ? await listWorkingNow(ctx, projectId) : null;
  const unit = DELIVERY_UNIT[project.category];
  // The viewer's own discipline here, even when their org role is PM or admin.
  const projectRole = internal ? await myProjectRole(ctx, projectId) : null;
  const roles = [scoped.role, projectRole];
  // Only developers and QA get a bug list in "Your work"; skip the query for everyone else.
  const bugs =
    internal && (roles.includes("developer") || roles.includes("qa"))
      ? (await listDefects(ctx, projectId)).rows
      : [];
  const kickoffHint =
    project.category === "landing_page"
      ? "approval of the LP list before anyone is assigned."
      : project.category === "daily_changes"
        ? "approval of the change list before anyone is assigned."
        : "approval of the plan & sitemap before anyone is assigned to pages.";
  return (
    <>
      <header className="mt-2 mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight">{project.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <span>
              {project.clientName ?? "No client set"} · {rows.length}{" "}
              {rows.length === 1 ? unit.singular : unit.plural}
            </span>
            {can(scoped, "project:manage") ? (
              <ProjectCategorySelect projectId={projectId} category={project.category} />
            ) : (
              <StatusChip tone="neutral" label={PROJECT_CATEGORY_LABEL[project.category]} />
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {internal && <LiveRefresh />}
          {internal && (
            <Button variant="outline" asChild>
              <Link href={`/projects/${projectId}/bugs`}>
                <Bug aria-hidden />
                Bug sheet
              </Link>
            </Button>
          )}
          {internal && (
            <Button variant="outline" asChild>
              <Link href={`/projects/${projectId}/changes`}>
                <FileDiff aria-hidden />
                Changes
              </Link>
            </Button>
          )}
          {internal && (
            <Button variant="outline" asChild>
              <Link href={`/projects/${projectId}/documents`}>
                <FileText aria-hidden />
                Documents
              </Link>
            </Button>
          )}
          {internal && (
            <Button variant="outline" asChild>
              <Link href={`/projects/${projectId}/status-report`}>
                <Newspaper aria-hidden />
                Status report
              </Link>
            </Button>
          )}
          {internal && (
            <Button variant="outline" asChild>
              <Link href={`/projects/${projectId}/accountability`}>
                <ListChecks aria-hidden />
                Who owes what
              </Link>
            </Button>
          )}
          {internal && (
            <Button variant="outline" asChild>
              <Link href={`/projects/${projectId}/members`}>
                <Users aria-hidden />
                Plan &amp; team
              </Link>
            </Button>
          )}
          {teamTime && (
            <Button variant="outline" asChild>
              <Link href={`/projects/${projectId}/budget`}>
                <Wallet aria-hidden />
                Budget
              </Link>
            </Button>
          )}
          {teamTime && (
            <Button variant="outline" asChild>
              <Link href={`/projects/${projectId}/time`}>
                <Clock aria-hidden />
                Time
              </Link>
            </Button>
          )}
          {can(scoped, "page:add") && (
            <AddPagesDialog projectId={projectId} category={project.category} />
          )}
        </div>
      </header>
      {internal && !project.baselineApprovedAt && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border bg-status-attention-soft px-4 py-3 text-sm"
        >
          <CircleAlert aria-hidden className="size-4 shrink-0 text-status-attention" />
          <p className="min-w-0 flex-1">
            <span className="font-semibold">Kickoff pending.</span> The BA records the client&apos;s{" "}
            {kickoffHint}
          </p>
          <Link
            href={`/projects/${projectId}/members`}
            className="font-semibold underline underline-offset-4 hover:no-underline"
          >
            Go to Plan &amp; team
          </Link>
        </div>
      )}
      {internal && (
        <YourWork
          ctx={scoped}
          projectRole={projectRole}
          projectId={projectId}
          rows={rows}
          bugs={bugs}
        />
      )}
      <RegisterTable
        rows={rows}
        internal={internal}
        category={project.category}
        working={
          working?.map((w) => ({
            pageId: w.pageId,
            userId: w.userId,
            name: w.name,
            item: w.item,
            startedAt: w.startedAt.toISOString(),
            state: w.state,
            stateSince: w.stateSince.toISOString(),
          })) ?? null
        }
      />
      <PagePanel />
    </>
  );
}

function RegisterSkeleton() {
  return (
    <div className="mt-2 flex flex-col gap-4">
      <Skeleton className="h-7 w-64" />
      <Skeleton className="h-10 w-full rounded-full" />
      <Skeleton className="h-96 w-full rounded-2xl" />
    </div>
  );
}
