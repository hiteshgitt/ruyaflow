"use client";

import { Download } from "lucide-react";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const VIEWS = [
  { view: "sessions", label: "Every session", hint: "One row per Start → Pause" },
  { view: "pages", label: "By page", hint: "Totals per page" },
  { view: "people", label: "By person", hint: "Totals per person" },
] as const;

/**
 * CSV downloads of team time. Dates are the viewer's own days: the range runs from local
 * midnight on "From" to the end of "To", sent as exact instants.
 */
export function ExportTimeControls({
  baseHref,
  scopeLabel,
}: {
  baseHref: string;
  scopeLabel: string;
}) {
  const id = useId();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const invalid = from !== "" && to !== "" && from > to;

  function href(view: string) {
    const q = new URLSearchParams({ view });
    if (from) q.set("from", new Date(`${from}T00:00:00`).toISOString());
    if (to) {
      const end = new Date(`${to}T00:00:00`);
      end.setDate(end.getDate() + 1);
      q.set("to", end.toISOString());
    }
    return `${baseHref}?${q}`;
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-2xl border bg-surface p-4"
    >
      <div>
        <h2 id={`${id}-title`} className="text-base font-bold">
          Export time · {scopeLabel}
        </h2>
        <p className="text-sm text-ink-muted">
          CSV for Excel or Google Sheets, in minutes. Leave the dates empty for all time.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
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
        {VIEWS.map((v) =>
          invalid ? (
            <span
              key={v.view}
              aria-disabled
              className="inline-flex h-9 items-center gap-2 rounded-full border px-4 text-sm font-semibold text-ink-muted opacity-60"
            >
              <Download aria-hidden className="size-4" />
              {v.label}
            </span>
          ) : (
            <a
              key={v.view}
              href={href(v.view)}
              download
              title={v.hint}
              className="inline-flex h-9 items-center gap-2 rounded-full border bg-surface px-4 text-sm font-semibold hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
            >
              <Download aria-hidden className="size-4" />
              {v.label}
            </a>
          ),
        )}
      </div>
      {invalid && (
        <p id={`${id}-err`} className="text-sm font-semibold text-status-negative">
          &ldquo;To&rdquo; is before &ldquo;From&rdquo;.
        </p>
      )}
    </section>
  );
}
