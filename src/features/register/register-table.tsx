"use client";

import {
  type SortingState,
  createColumnHelper,
  createSortedRowModel,
  functionalUpdate,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ExternalLink,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { useQueryState, useQueryStates } from "nuqs";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { OwnerCell } from "@/components/owner-cell";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  DELIVERY_UNIT,
  STAGE_LABEL,
  STAGE_OPTIONS,
  approvalChip,
  formatDate,
  qaChip,
  relativeTime,
  stageChip,
} from "@/lib/display";
import { formatActive } from "@/lib/time";
import { cn } from "@/lib/utils";
import { TASK_CHANGED_EVENT } from "@/features/shell/running-task-chip";
import type { ProjectCategory } from "@/server/db/schema/enums";
import type { RegisterRow } from "@/server/services/pages";
import { SourceTip } from "./cells";
import { registerParams, selectedPageParam } from "./search-params";

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { basic: sortFn_basic, alphanumeric: sortFn_alphanumeric },
});

const helper = createColumnHelper<typeof features, RegisterRow>();

/** A running timer on a page, as the PM/BA/lead "Working now" column shows it. */
export type WorkingCell = {
  pageId: string;
  userId: string;
  name: string;
  item: string;
  startedAt: string;
  state: "active" | "running" | "idle" | "no_signal";
  stateSince: string;
};

function columnsFor(
  internal: boolean,
  columnHeader: string,
  working: Map<string, WorkingCell[]> | null,
  now: number,
) {
  return helper.columns([
    helper.accessor((r) => r.key, {
      id: "page",
      header: columnHeader,
      sortFn: "alphanumeric",
      cell: ({ row }) => <PageCell row={row.original} />,
    }),
    helper.accessor((r) => STAGE_OPTIONS.indexOf(r.stage), {
      id: "stage",
      header: "Stage",
      sortFn: "basic",
      cell: ({ row }) => <StatusChip {...stageChip(row.original.stage)} />,
    }),
    helper.accessor((r) => r.owner?.name ?? "", {
      id: "owner",
      header: "Owner",
      sortFn: "alphanumeric",
      cell: ({ row }) => <OwnerCell owner={row.original.owner} />,
    }),
    ...(working
      ? [
          helper.display({
            id: "working",
            header: "Working now",
            cell: ({ row }) => (
              <WorkingNowCell entries={working.get(row.original.id) ?? []} now={now} />
            ),
          }),
        ]
      : []),
    helper.display({
      id: "figma",
      header: "Figma design",
      cell: ({ row }) => (
        <LinkCell url={row.original.designUrl} label="View design" page={row.original.key} />
      ),
    }),
    helper.display({
      id: "designApproval",
      header: "Client design approval",
      cell: ({ row }) => <ApprovalCell status={row.original.measures.designApproval} />,
    }),
    helper.display({
      id: "staging",
      header: "Staging",
      cell: ({ row }) => (
        <LinkCell url={row.original.buildUrl} label="View staging" page={row.original.key} />
      ),
    }),
    helper.display({
      id: "bugs",
      header: "Bugs",
      cell: ({ row }) => {
        const m = row.original.measures.qa;
        const chip = <StatusChip {...qaChip(m)} />;
        if (!internal) return chip;
        return (
          <Link
            href={`/projects/${row.original.projectId}/bugs?page=${row.original.id}`}
            aria-label={`${qaChip(m).label} — open bug sheet for ${row.original.key}`}
            className="inline-flex rounded-full hover:opacity-80 focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
          >
            {chip}
          </Link>
        );
      },
    }),
    helper.display({
      id: "qaSignoff",
      header: "QA sign-off",
      cell: ({ row }) => <ApprovalCell status={row.original.measures.qaSignoff} />,
    }),
    helper.display({
      id: "internalSignoff",
      header: "Internal review",
      cell: ({ row }) => <ApprovalCell status={row.original.measures.internalSignoff} />,
    }),
    helper.display({
      id: "next",
      header: "Next step",
      cell: ({ row }) => {
        const [step, ...rest] = row.original.nextSteps;
        if (row.original.stage === "done") return <StatusChip tone="positive" label="Done" />;
        if (!step) return <span className="text-ink-muted">—</span>;
        return (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-semibold">{step.label}</span>
            <span className="text-xs text-ink-muted">
              {step.role}
              {rest.length > 0 ? ` · +${rest.length} more` : ""}
            </span>
          </span>
        );
      },
    }),
    helper.accessor((r) => (r.dueDate ? new Date(r.dueDate).getTime() : undefined), {
      id: "due",
      header: "Due",
      sortFn: "basic",
      sortUndefined: "last",
      cell: ({ row }) => <span className="tabular-nums">{formatDate(row.original.dueDate)}</span>,
    }),
    helper.accessor((r) => new Date(r.updatedAt).getTime(), {
      id: "updated",
      header: "Updated",
      sortFn: "basic",
      cell: ({ row }) => (
        <span className="text-ink-muted tabular-nums">{relativeTime(row.original.updatedAt)}</span>
      ),
    }),
  ]);
}

/** Figma / staging link: opens in a new tab. A missing link stays visible as a problem. */
function LinkCell({ url, label, page }: { url: string | null; label: string; page: string }) {
  if (!url) return <StatusChip tone="unknown" label="Missing" />;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label} for ${page} (opens in new tab)`}
      className="inline-flex items-center gap-1 rounded-sm font-semibold text-brand-blue hover:underline focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
    >
      {label}
      <ExternalLink aria-hidden className="size-3" />
    </a>
  );
}

function ApprovalCell({ status }: { status: RegisterRow["measures"]["designApproval"] }) {
  return (
    <SourceTip source={status.source} evaluatedAt={status.evaluatedAt}>
      <StatusChip {...approvalChip(status)} />
    </SourceTip>
  );
}

function PageCell({ row }: { row: RegisterRow }) {
  const [, setSelected] = useQueryState("page", selectedPageParam);
  return (
    <button
      type="button"
      data-row-button
      onClick={() => void setSelected(row.id)}
      className="flex w-full min-w-0 flex-col items-start rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
    >
      <span className="flex items-center gap-2">
        <span className="rounded-full bg-surface-muted px-1.5 text-[11px] font-bold tabular-nums">
          {row.key}
        </span>
        <span className="truncate font-semibold">{row.name}</span>
        {row.importedAt && (
          <span
            title={`Brought in from past records${row.finishedOn ? ` · finished ${row.finishedOn}` : ""}`}
            className="rounded-full border border-dashed px-1.5 text-[11px] font-semibold text-ink-muted"
          >
            Imported
          </span>
        )}
      </span>
      <span className="truncate text-xs text-ink-muted">{row.path}</span>
    </button>
  );
}

function isBlocked(r: RegisterRow) {
  return r.measures.openBlockers > 0 || r.measures.qa.state === "blocking_defects";
}

export function RegisterTable({
  rows,
  internal,
  category = "website",
  working = null,
}: {
  rows: RegisterRow[];
  internal: boolean;
  category?: ProjectCategory;
  /** Running timers by page; null when the viewer can't see team time. */
  working?: WorkingCell[] | null;
}) {
  const copy = DELIVERY_UNIT[category];
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const byPage = useMemo(() => {
    if (!working) return null;
    const m = new Map<string, WorkingCell[]>();
    for (const w of working) m.set(w.pageId, [...(m.get(w.pageId) ?? []), w]);
    return m;
  }, [working]);
  // Live view: refresh when a timer starts/stops here, and every minute for everyone else's.
  const live = working !== null;
  useEffect(() => {
    if (!live) return;
    const refresh = () => {
      setNow(Date.now());
      router.refresh();
    };
    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 60_000);
    window.addEventListener(TASK_CHANGED_EVENT, refresh);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener(TASK_CHANGED_EVENT, refresh);
    };
  }, [live, router]);
  const columns = useMemo(
    () => columnsFor(internal, copy.column, byPage, now),
    [internal, copy.column, byPage, now],
  );
  const [{ q, stage, blocked, sort }, setParams] = useQueryStates(registerParams);
  const [selected] = useQueryState("page", selectedPageParam);

  const sorting: SortingState = sort
    ? [{ id: sort.replace(/^-/, ""), desc: sort.startsWith("-") }]
    : [];

  const data = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!needle || [r.key, r.name, r.path].some((v) => v?.toLowerCase().includes(needle))) &&
        (stage.length === 0 || stage.includes(r.stage)) &&
        (!blocked || isBlocked(r)),
    );
  }, [rows, q, stage, blocked]);

  const table = useTable({
    features,
    columns,
    data,
    state: { sorting },
    onSortingChange: (updater) => {
      const [next] = functionalUpdate(updater, sorting);
      void setParams({ sort: next ? `${next.desc ? "-" : ""}${next.id}` : null });
    },
  });

  function onKeyDown(e: KeyboardEvent<HTMLTableSectionElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const buttons = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-row-button]"),
    );
    const i = buttons.findIndex((b) => b === document.activeElement);
    if (i === -1) return;
    e.preventDefault();
    buttons[
      e.key === "ArrowDown" ? Math.min(i + 1, buttons.length - 1) : Math.max(i - 1, 0)
    ]?.focus();
  }

  const filtered = q !== "" || stage.length > 0 || blocked;

  return (
    <section aria-label={copy.registerAria} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative">
          <span className="sr-only">{copy.searchAria}</span>
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted"
          />
          <Input
            type="search"
            value={q}
            onChange={(e) => void setParams({ q: e.target.value || null })}
            placeholder="Search ID, name or path"
            className="h-9 w-64 rounded-full pl-9"
          />
        </label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              Stage{stage.length > 0 ? ` · ${stage.length}` : ""}
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {STAGE_OPTIONS.map((s) => (
              <DropdownMenuCheckboxItem
                key={s}
                checked={stage.includes(s)}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) =>
                  void setParams({ stage: on ? [...stage, s] : stage.filter((x) => x !== s) })
                }
              >
                {STAGE_LABEL[s]}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="outline"
          size="sm"
          aria-pressed={blocked}
          onClick={() => void setParams({ blocked: blocked ? null : true })}
          className={cn(
            blocked && "border-status-negative bg-status-negative-soft text-status-negative",
          )}
        >
          Blocked only
        </Button>

        {stage.map((s) => (
          <FilterChip
            key={s}
            label={STAGE_LABEL[s]}
            onRemove={() => void setParams({ stage: stage.filter((x) => x !== s) })}
          />
        ))}
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void setParams({ q: null, stage: null, blocked: null })}
          >
            Clear all
          </Button>
        )}
        <p className="ml-auto text-sm text-ink-muted tabular-nums" aria-live="polite">
          {data.length} of {rows.length} {copy.plural}
        </p>
      </div>

      <div className="max-h-[calc(100vh-14rem)] overflow-auto rounded-2xl border border-border bg-surface">
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <caption className="sr-only">{copy.registerHelp}</caption>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header, i) => {
                  const sorted = header.column.getIsSorted();
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={
                        sorted === "asc"
                          ? "ascending"
                          : sorted === "desc"
                            ? "descending"
                            : undefined
                      }
                      className={cn(
                        "sticky top-0 z-10 border-b border-border bg-surface-muted px-3 py-2 text-left text-xs font-semibold whitespace-nowrap text-ink-muted",
                        i === 0 && "left-0 z-20 min-w-64",
                      )}
                    >
                      {header.column.getCanSort() ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="inline-flex items-center gap-1 rounded-sm hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                        >
                          <table.FlexRender header={header} />
                          {sorted === "asc" ? (
                            <ArrowUp aria-hidden className="size-3" />
                          ) : sorted === "desc" ? (
                            <ArrowDown aria-hidden className="size-3" />
                          ) : (
                            <ArrowUpDown aria-hidden className="size-3 opacity-40" />
                          )}
                        </button>
                      ) : (
                        <table.FlexRender header={header} />
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody onKeyDown={onKeyDown}>
            {table.getRowModel().rows.map((row) => {
              const isSelected = row.original.id === selected;
              return (
                <tr
                  key={row.id}
                  aria-selected={isSelected}
                  className={cn(
                    "group",
                    isSelected ? "bg-status-progress-soft" : "hover:bg-surface-muted",
                  )}
                >
                  {row.getAllCells().map((cell, i) => (
                    <td
                      key={cell.id}
                      className={cn(
                        "border-b border-border px-3 py-2 align-middle whitespace-nowrap",
                        i === 0 &&
                          "sticky left-0 z-[1] max-w-72 bg-surface group-hover:bg-surface-muted",
                        i === 0 &&
                          isSelected &&
                          "bg-status-progress-soft shadow-[inset_2px_0_0_var(--color-brand-blue)] group-hover:bg-status-progress-soft",
                        i === 9 && "max-w-56",
                      )}
                    >
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {data.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-ink-muted">
            {rows.length === 0 ? copy.emptyProject : copy.emptyFiltered}
          </p>
        )}
      </div>
    </section>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex h-8 items-center gap-1 rounded-full bg-ink pr-1 pl-3 text-xs font-semibold text-ink-inverse">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label} filter`}
        className="grid size-6 place-items-center rounded-full hover:bg-ink-inverse/20 focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
}

const LIVE_LABEL: Record<WorkingCell["state"], string> = {
  active: "Active",
  running: "Timer running",
  idle: "Idle",
  no_signal: "No signal",
};

function WorkingNowCell({ entries, now }: { entries: WorkingCell[]; now: number }) {
  if (entries.length === 0) return <span className="text-ink-muted">—</span>;
  return (
    <ul className="flex flex-col gap-1">
      {entries.map((w) => {
        const elapsed = formatActive(Math.max(0, now - new Date(w.startedAt).getTime()));
        const quiet = w.state === "idle" || w.state === "no_signal";
        const since = quiet
          ? ` ${formatActive(Math.max(0, now - new Date(w.stateSince).getTime())).toLowerCase()}`
          : "";
        return (
          <li key={`${w.userId}:${w.item}`} className="flex min-w-0 flex-col leading-tight">
            <span className="flex items-center gap-1.5 font-semibold">
              <span
                aria-hidden
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  quiet ? "border border-dashed border-ink-muted" : "bg-brand-green",
                )}
              />
              <span className="truncate">{w.name}</span>
            </span>
            <span className="truncate text-xs text-ink-muted" title={w.item}>
              {LIVE_LABEL[w.state]}
              {since} · {elapsed} · {w.item}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
