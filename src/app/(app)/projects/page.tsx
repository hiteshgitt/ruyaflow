import { Plus, Upload } from "lucide-react";
import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Scribble } from "@/components/scribble";
import { Skeleton } from "@/components/ui/skeleton";
import { NewProjectDialog } from "@/features/projects/new-project-dialog";
import { ProjectCategoryBrowser } from "@/features/projects/project-category-browser";
import { cn } from "@/lib/utils";
import { can } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { listMyReviews } from "@/server/services/client-reviews";
import { type ProjectSummary, listProjectSummaries } from "@/server/services/pages";

export const metadata: Metadata = { title: "Projects · RuyaFlow" };

export default function ProjectsPage() {
  return (
    <div className="relative flex-1">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-80 hero-glow" />
      <div className="relative mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
        <Suspense fallback={<ProjectGridSkeleton />}>
          <ProjectGrid />
        </Suspense>
      </div>
    </div>
  );
}

async function ProjectGrid() {
  const { ctx, user } = await getCtx();
  const projects = await listProjectSummaries(ctx);
  const manage = can(ctx, "project:manage");
  const firstName = user.name.trim().split(/\s+/)[0] || "there";
  // Clients land here after sign-in: point them at what is waiting for their decision.
  const waiting =
    ctx.role === "client_reviewer"
      ? (await listMyReviews(ctx)).filter((r) => r.status === "open").length
      : 0;
  return (
    <>
      {waiting > 0 && (
        <Link
          href="/review"
          className="mb-6 flex items-center justify-between gap-3 rounded-2xl border bg-status-attention-soft px-4 py-3 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
        >
          {waiting} {waiting === 1 ? "page is" : "pages are"} waiting for your review
          <span className="underline underline-offset-4">Open reviews</span>
        </Link>
      )}
      <div className="flex animate-rise flex-wrap items-end justify-between gap-6">
        <div>
          <p className="text-sm font-semibold text-ink-muted">
            {greeting()}, {firstName}
          </p>
          <h1 className="mt-2 max-w-2xl text-4xl leading-[1.05] font-extrabold tracking-tight sm:text-5xl">
            Every page, backed by <Scribble>evidence</Scribble>.
          </h1>
        </div>
        {manage && (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/projects/import"
              className="inline-flex h-10 items-center gap-2 rounded-full border bg-surface px-4 text-sm font-semibold hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
            >
              <Upload aria-hidden className="size-4" />
              Import past projects
            </Link>
            <NewProjectDialog />
          </div>
        )}
      </div>
      {projects.length === 0 ? (
        <EmptyProjects manage={manage} />
      ) : (
        <>
          <PortfolioStats projects={projects} />
          <ProjectCategoryBrowser projects={projects} />
        </>
      )}
    </>
  );
}

function greeting(now = new Date()) {
  const h = now.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function PortfolioStats({ projects }: { projects: ProjectSummary[] }) {
  const sum = (f: (p: ProjectSummary) => number) => projects.reduce((n, p) => n + f(p), 0);
  const inFlight = sum((p) => p.pageCount - p.stages.done);
  const done = sum((p) => p.stages.done);
  const total = sum((p) => p.pageCount);
  // Clients don't see the bug sheet, so the bug tile is omitted rather than shown as 0.
  const bugsKnown = projects.every((p) => p.openBugs !== null);
  const bugs = sum((p) => p.openBugs?.total ?? 0);
  const severe = sum((p) => p.openBugs?.severe ?? 0);

  const active = projects.filter((p) => p.status === "active" || p.status === "on_hold").length;
  const past = projects.length - active;
  const tiles = [
    {
      value: active,
      label: past > 0 ? `active projects · ${past} past` : "active projects",
      className: "bg-brand-blue text-ink-inverse",
    },
    { value: inFlight, label: "pages in flight", className: "bg-brand-yellow text-on-brand" },
    ...(bugsKnown
      ? [
          {
            value: bugs,
            label: severe > 0 ? `open bugs · ${severe} critical or major` : "open bugs",
            className: "bg-brand-orange text-on-brand",
          },
        ]
      : []),
    { value: done, label: `of ${total} pages done`, className: "bg-brand-green text-on-brand" },
  ];

  return (
    <section aria-label="Portfolio at a glance" className="mt-10">
      <ul
        className={cn(
          "grid grid-cols-2 gap-4",
          tiles.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3",
        )}
      >
        {tiles.map((t, i) => (
          <li
            key={t.label}
            style={{ "--i": i + 1 } as React.CSSProperties}
            className={cn(
              "animate-rise rounded-3xl p-5 pt-8 transition-transform duration-300 scalloped hover:-translate-y-1 sm:p-6 sm:pt-9",
              t.className,
            )}
          >
            <p className="text-5xl font-extrabold tracking-tight tabular-nums">{t.value}</p>
            <p className="mt-2 text-sm font-semibold">{t.label}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EmptyProjects({ manage }: { manage: boolean }) {
  return (
    <div className="mt-10 flex animate-rise flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-brand-blue/40 bg-status-progress-soft px-6 py-16 text-center">
      <span
        aria-hidden
        className="grid size-12 place-items-center rounded-full bg-brand-blue text-ink-inverse"
      >
        <Plus className="size-6" />
      </span>
      <p className="text-lg font-bold">No projects yet</p>
      <p className="max-w-sm text-sm text-ink-muted">
        {manage
          ? "Create your first project, add its pages, then bring your team onto it."
          : "You’ll see projects here once a project manager adds you to one."}
      </p>
    </div>
  );
}

function ProjectGridSkeleton() {
  return (
    <div>
      <Skeleton className="h-4 w-40" />
      <Skeleton className="mt-3 h-12 w-full max-w-xl" />
      <div className="mt-10 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-32 rounded-3xl" />
        ))}
      </div>
      <div className="mt-12 grid gap-4 md:grid-cols-2">
        <Skeleton className="h-44 rounded-2xl" />
        <Skeleton className="h-44 rounded-2xl" />
      </div>
    </div>
  );
}
