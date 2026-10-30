import { ArrowRight, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Scribble } from "@/components/scribble";
import { StatusChip } from "@/components/status-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { NewProjectDialog } from "@/features/projects/new-project-dialog";
import { STAGE_LABEL } from "@/lib/display";
import { cn } from "@/lib/utils";
import { can } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { STAGES, type Stage } from "@/server/db/schema/enums";
import { type ProjectSummary, listProjectSummaries } from "@/server/services/pages";

export const metadata: Metadata = { title: "Projects · RuyaFlow" };

/** Stage bar fills: a calm ink ramp that ends in green at done. Counts are always written out too. */
const STAGE_FILL: Record<Stage, string> = {
  design: "bg-ink/15",
  development: "bg-ink/35",
  qa: "bg-ink/55",
  internal_review: "bg-ink/80",
  done: "bg-brand-green",
};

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
  return (
    <>
      <div className="flex animate-rise flex-wrap items-end justify-between gap-6">
        <div>
          <p className="text-sm font-semibold text-ink-muted">
            {greeting()}, {firstName}
          </p>
          <h1 className="mt-2 max-w-2xl text-4xl leading-[1.05] font-extrabold tracking-tight sm:text-5xl">
            Every page, backed by <Scribble>evidence</Scribble>.
          </h1>
        </div>
        {manage && <NewProjectDialog />}
      </div>
      {projects.length === 0 ? (
        <EmptyProjects manage={manage} />
      ) : (
        <>
          <PortfolioStats projects={projects} />
          <div className="mt-12 flex items-baseline justify-between gap-4">
            <h2 className="text-xl font-extrabold tracking-tight">Projects</h2>
            <p className="text-sm text-ink-muted tabular-nums">
              {projects.length} {projects.length === 1 ? "website" : "websites"}
            </p>
          </div>
          <ProjectList projects={projects} />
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

  const tiles = [
    {
      value: projects.length,
      label: "active projects",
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

function ProjectList({ projects }: { projects: ProjectSummary[] }) {
  return (
    <ul className="mt-4 grid gap-4 md:grid-cols-2">
      {projects.map((p, i) => (
        <li key={p.id} className="animate-rise" style={{ "--i": i + 5 } as React.CSSProperties}>
          <ProjectCard project={p} />
        </li>
      ))}
    </ul>
  );
}

function ProjectCard({ project: p }: { project: ProjectSummary }) {
  const active = STAGES.filter((s) => p.stages[s] > 0);
  return (
    <Link
      href={`/projects/${p.id}`}
      className="group flex h-full flex-col gap-5 rounded-2xl border bg-surface p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-lift"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-lg font-extrabold tracking-tight">{p.name}</p>
          <p className="mt-0.5 truncate text-sm text-ink-muted">
            {p.clientName ?? "No client set"}
          </p>
        </div>
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-full bg-ink text-ink-inverse transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-rotate-12"
        >
          <ArrowRight className="size-4" />
        </span>
      </div>

      {p.pageCount === 0 ? (
        <p className="rounded-xl border border-dashed px-3 py-2.5 text-sm text-ink-muted">
          No pages yet — the BA adds the sitemap first.
        </p>
      ) : (
        <div>
          <div
            className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-surface-muted"
            aria-hidden
          >
            {active.map((s) => (
              <span
                key={s}
                className={cn("h-full first:rounded-l-full last:rounded-r-full", STAGE_FILL[s])}
                style={{ width: `${(p.stages[s] / p.pageCount) * 100}%` }}
              />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-muted">
            {active.map((s) => (
              <li key={s} className="flex items-center gap-1.5">
                <span aria-hidden className={cn("size-2 rounded-full", STAGE_FILL[s])} />
                {STAGE_LABEL[s]}
                <span className="font-bold text-ink tabular-nums">{p.stages[s]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-4">
        <span className="text-sm font-semibold tabular-nums">
          {p.stages.done}/{p.pageCount}{" "}
          <span className="font-medium text-ink-muted">pages done</span>
        </span>
        {p.openBugs && (
          <span className="ml-auto">
            {p.openBugs.total === 0 ? (
              <StatusChip tone="positive" label="No open bugs" />
            ) : (
              <StatusChip
                tone={p.openBugs.severe > 0 ? "negative" : "attention"}
                label={`${p.openBugs.total} open ${p.openBugs.total === 1 ? "bug" : "bugs"}${p.openBugs.severe > 0 ? ` · ${p.openBugs.severe} severe` : ""}`}
              />
            )}
          </span>
        )}
      </div>
    </Link>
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
