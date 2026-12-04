"use client";

import { Download, FileSpreadsheet, LayoutList, Users } from "lucide-react";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

const VIEWS = [
  {
    view: "pages",
    label: "By page",
    hint: "Total time per page, split by verified, tasks, bugs and page work.",
    icon: LayoutList,
  },
  {
    view: "people",
    label: "By person",
    hint: "Total time per person on each project.",
    icon: Users,
  },
  {
    view: "sessions",
    label: "Every session",
    hint: "One row per Start → Pause, with how it ended and any corrections.",
    icon: FileSpreadsheet,
  },
] as const;

type Period = "all" | "week" | "month" | "last_month" | "custom";
const PERIODS: { value: Period; label: string }[] = [
  { value: "all", label: "All time" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "custom", label: "Custom" },
];

/** Local-midnight range for a preset; `to` is exclusive. */
function presetRange(p: Period, now = new Date()): { from: Date | null; to: Date | null } {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (p === "week") {
    const from = new Date(day);
    from.setDate(day.getDate() - ((day.getDay() + 6) % 7)); // Monday
    return { from, to: null };
  }
  if (p === "month") return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: null };
  if (p === "last_month")
    return {
      from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
      to: new Date(now.getFullYear(), now.getMonth(), 1),
    };
  return { from: null, to: null };
}

/**
 * CSV downloads of team time. Dates are the viewer's own days: the range runs from local
 * midnight on "From" to the end of "To", sent as exact instants.
 */
export function ExportTimeControls({
  baseHref,
  scopeLabel,
  title = "Export time",
}: {
  baseHref: string;
  scopeLabel: string;
  title?: string;
}) {
  const id = useId();
  const [period, setPeriod] = useState<Period>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const invalid = period === "custom" && from !== "" && to !== "" && from > to;

  function range() {
    if (period !== "custom") return presetRange(period);
    const end = to ? new Date(`${to}T00:00:00`) : null;
    end?.setDate(end.getDate() + 1);
    return { from: from ? new Date(`${from}T00:00:00`) : null, to: end };
  }

  function href(view: string) {
    const q = new URLSearchParams({ view });
    const r = range();
    if (r.from) q.set("from", r.from.toISOString());
    if (r.to) q.set("to", r.to.toISOString());
    return `${baseHref}?${q}`;
  }

  return (
    <section aria-labelledby={`${id}-title`} className="rounded-2xl border bg-surface p-5">
      <h2 id={`${id}-title`} className="text-base font-bold">
        {title}
      </h2>
      <p className="mt-0.5 text-sm text-ink-muted">
        {scopeLabel} · CSV for Excel or Google Sheets, times in minutes.
      </p>

      <fieldset className="mt-4">
        <legend className="text-xs font-bold tracking-wide text-ink-muted uppercase">Period</legend>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              type="button"
              aria-pressed={period === p.value}
              onClick={() => setPeriod(p.value)}
              className={cn(
                "h-8 rounded-full border px-3.5 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none",
                period === p.value
                  ? "border-ink bg-ink text-ink-inverse"
                  : "bg-surface text-ink-muted hover:bg-surface-muted hover:text-ink",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        {period === "custom" && (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-from`}>From</Label>
              <Input
                id={`${id}-from`}
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="w-40"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-to`}>To</Label>
              <Input
                id={`${id}-to`}
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                aria-invalid={invalid}
                aria-describedby={invalid ? `${id}-err` : undefined}
                className="w-40"
              />
            </div>
            {invalid && (
              <p id={`${id}-err`} className="pb-2 text-sm font-semibold text-status-negative">
                &ldquo;To&rdquo; is before &ldquo;From&rdquo;.
              </p>
            )}
          </div>
        )}
      </fieldset>

      <ul className="mt-5 grid gap-3 sm:grid-cols-3">
        {VIEWS.map((v) => (
          <li key={v.view} className="flex flex-col gap-3 rounded-2xl border bg-canvas/60 p-4">
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className="grid size-9 shrink-0 place-items-center rounded-full bg-status-progress-soft"
              >
                <v.icon className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold">{v.label}</p>
                <p className="text-xs text-ink-muted">{v.hint}</p>
              </div>
            </div>
            {invalid ? (
              <span
                aria-disabled
                className="mt-auto inline-flex h-8 w-fit items-center gap-2 rounded-full border px-3.5 text-sm font-semibold text-ink-muted opacity-60"
              >
                <Download aria-hidden className="size-4" />
                Download CSV
              </span>
            ) : (
              <a
                href={href(v.view)}
                download
                className="mt-auto inline-flex h-8 w-fit items-center gap-2 rounded-full bg-ink px-3.5 text-sm font-semibold text-ink-inverse hover:bg-ink/90 focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2 focus-visible:outline-none"
              >
                <Download aria-hidden className="size-4" />
                Download CSV
                <span className="sr-only">: {v.label}</span>
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
