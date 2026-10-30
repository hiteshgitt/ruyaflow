"use client";

import type { ReactNode } from "react";
import { StatusChip } from "@/components/status-chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { relativeTime } from "@/lib/display";

/** Computed values say where they came from and when ("source · updated 2h ago"). */
export function SourceTip({
  source,
  evaluatedAt,
  children,
}: {
  source: string;
  evaluatedAt: Date;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{children}</span>
      </TooltipTrigger>
      <TooltipContent>
        From {source} · updated {relativeTime(evaluatedAt)}
      </TooltipContent>
    </Tooltip>
  );
}

/** Slim bar + "done/total". The denominator is always visible; never a bare percentage. */
export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  if (total === 0) return <StatusChip tone="unknown" label="None defined" />;
  const pct = Math.round((done / total) * 100);
  return (
    <span className="inline-flex items-center gap-2">
      <span
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={`${done} of ${total}`}
        className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-muted"
      >
        <span
          className={
            done === total ? "block h-full bg-status-positive" : "block h-full bg-status-progress"
          }
          style={{ width: `${pct}%` }}
        />
      </span>
      <span className="text-xs font-semibold tabular-nums">
        {done}/{total}
      </span>
    </span>
  );
}
