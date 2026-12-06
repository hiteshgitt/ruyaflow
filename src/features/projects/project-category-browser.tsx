"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { StatusChip } from "@/components/status-chip";
import { DELIVERY_UNIT, PROJECT_CATEGORY_LABEL, STAGE_LABEL } from "@/lib/display";
import { cn } from "@/lib/utils";
import {
  PROJECT_CATEGORIES,
  STAGES,
  type ProjectCategory,
  type Stage,
} from "@/server/db/schema/enums";
import type { ProjectSummary } from "@/server/services/pages";

const FILTERS = ["all", ...PROJECT_CATEGORIES] as const;

const categoryParam = parseAsStringLiteral(FILTERS).withDefault("all");
const SHOW = ["current", "past"] as const;
const showParam = parseAsStringLiteral(SHOW).withDefault("current");

/** Finished or archived (including imported history) vs. work still going. */
const isPast = (p: ProjectSummary) => p.status === "completed" || p.status === "archived";

/** Stage bar fills: a calm ink ramp that ends in green at done. Counts are always written out too. */
const STAGE_FILL: Record<Stage, string> = {
  design: "bg-ink/15",
  development: "bg-ink/35",
  qa: "bg-ink/55",
  internal_review: "bg-ink/80",
  done: "bg-brand-green",
};

/**
 * Projects home list with Website / Landing page / Daily changes tabs (URL `?category=`).
 * Category is for sorting only — gates stay the same.
 */
export function ProjectCategoryBrowser({ projects }: { projects: ProjectSummary[] }) {
  const [filter, setFilter] = useQueryState("category", categoryParam);
  const [show, setShow] = useQueryState("show", showParam);
  const pastCount = projects.filter(isPast).length;
  const inView = projects.filter((p) => (show === "past" ? isPast(p) : !isPast(p)));
  const counts = Object.fromEntries(
    PROJECT_CATEGORIES.map((c) => [c, inView.filter((p) => p.category === c).length]),
  ) as Record<ProjectCategory, number>;
  const visible = filter === "all" ? inView : inView.filter((p) => p.category === filter);

  return (
    <>
      <div className="mt-12 flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-extrabold tracking-tight">
              {show === "past" ? "Past projects" : "Projects"}
            </h2>
            {(pastCount > 0 || show === "past") && (
              <div
                role="group"
                aria-label="Current or past projects"
                className="flex gap-1 rounded-full border bg-surface p-0.5 text-xs font-semibold"
              >
                {SHOW.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={show === v}
                    onClick={() => void setShow(v === "current" ? null : v)}
                    className={cn(
                      "rounded-full px-3 py-1 transition-colors focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none",
                      show === v
                        ? "bg-ink text-ink-inverse"
                        : "text-ink-muted hover:bg-surface-muted hover:text-ink",
                    )}
                  >
                    {v === "current"
                      ? `Current ${projects.length - pastCount}`
                      : `Past ${pastCount}`}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="text-sm text-ink-muted tabular-nums">
            {visible.length} {visible.length === 1 ? "project" : "projects"}
            {filter !== "all" ? ` · ${PROJECT_CATEGORY_LABEL[filter]}` : ""}
          </p>
        </div>
        <div
          role="tablist"
          aria-label="Project category"
          className="flex flex-wrap gap-2 rounded-full border bg-surface p-1"
        >
          {FILTERS.map((f) => {
            const selected = filter === f;
            const count = f === "all" ? inView.length : counts[f];
            const label = f === "all" ? "All" : PROJECT_CATEGORY_LABEL[f];
            return (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => void setFilter(f === "all" ? null : f)}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors",
                  selected
                    ? "bg-ink text-ink-inverse"
                    : "text-ink-muted hover:bg-surface-muted hover:text-ink",
                )}
              >
                {label}
                <span className="ml-1.5 tabular-nums opacity-80">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-dashed px-4 py-10 text-center text-sm text-ink-muted">
          {show === "past"
            ? "No finished or imported projects here yet."
            : "No projects in this category yet."}
        </p>
      ) : (
        <ul className="mt-4 grid gap-4 md:grid-cols-2">
          {visible.map((p, i) => (
            <li key={p.id} className="animate-rise" style={{ "--i": i + 5 } as React.CSSProperties}>
              <ProjectCard project={p} />
            </li>
          ))}
        </ul>
      )}
    </>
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

      <div className="flex flex-wrap gap-2">
        <StatusChip tone="neutral" label={PROJECT_CATEGORY_LABEL[p.category]} />
        {isPast(p) && (
          <StatusChip
            tone={p.status === "completed" ? "positive" : "neutral"}
            label={p.status === "completed" ? "Completed" : "Archived"}
          />
        )}
        {p.importSource && <StatusChip tone="unknown" label="Imported" />}
      </div>

      {p.pageCount === 0 ? (
        <p className="rounded-xl border border-dashed px-3 py-2.5 text-sm text-ink-muted">
          {DELIVERY_UNIT[p.category].emptyProject}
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
          <span className="font-medium text-ink-muted">
            {DELIVERY_UNIT[p.category].plural} done
          </span>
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
