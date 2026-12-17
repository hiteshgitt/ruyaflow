"use client";

import { Bot, ChevronRight, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, useTransition } from "react";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { relativeTime } from "@/lib/display";
import { CHECK_GROUPS, CHECK_GROUP_LABEL, type CheckGroup } from "@/lib/site-checks";
import type { Tone } from "@/lib/display";
import type { CheckRunView, PageChecks } from "@/server/services/site-checks";
import { loadPageChecks, requestCheckRun } from "./actions";

const POLL_MS = 4000;

const RESULT_CHIP: Record<
  CheckRunView["results"][number]["status"],
  { tone: Tone; label: string }
> = {
  passed: { tone: "positive", label: "Passed" },
  failed: { tone: "negative", label: "Failed" },
  unavailable: { tone: "unknown", label: "Unavailable" },
};

const RUN_CHIP: Record<CheckRunView["status"], { tone: Tone; label: string }> = {
  queued: { tone: "progress", label: "Queued" },
  running: { tone: "progress", label: "Running" },
  completed: { tone: "positive", label: "Completed" },
  error: { tone: "negative", label: "Run failed" },
  interrupted: { tone: "unknown", label: "Interrupted" },
};

/**
 * Automated checks of the current staging build: evidence for QA, never a sign-off.
 * `buildUrl` re-loads the panel when the staging link changes (a new run is queued then).
 */
export function AutomatedChecks({ pageId, buildUrl }: { pageId: string; buildUrl: string | null }) {
  const [data, setData] = useState<PageChecks | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const load = useCallback(async () => {
    const res = await loadPageChecks(pageId);
    if (res.ok) {
      setData(res.data);
      setError(null);
    } else setError(res.error);
    return res.ok ? res.data : null;
  }, [pageId]);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const d = await load();
      const active = d?.latest && (d.latest.status === "queued" || d.latest.status === "running");
      if (!stop && active) timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [load, buildUrl]);

  function run() {
    setError(null);
    start(async () => {
      const res = await requestCheckRun(pageId);
      if (!res.ok) return setError(res.error);
      // Poll until the run finishes.
      const poll = async () => {
        const d = await load();
        if (d?.latest && (d.latest.status === "queued" || d.latest.status === "running"))
          setTimeout(poll, POLL_MS);
      };
      await poll();
    });
  }

  if (!data)
    return error ? (
      <p className="text-sm text-status-negative">{error}</p>
    ) : (
      <p className="text-sm text-ink-muted">Loading automated checks…</p>
    );

  const { latest, latestCompleted, hasBuild, canRun } = data;
  const active = latest && (latest.status === "queued" || latest.status === "running");
  const shown = latestCompleted;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Bot aria-hidden className="size-4 text-ink-muted" />
        <span className="text-ink-muted">
          Automation · evidence for QA, not a sign-off. HTML and headers only, no browser.
        </span>
      </div>

      {!hasBuild && (
        <p className="rounded-lg border-2 border-dashed px-3 py-2 text-sm text-ink-muted">
          No staging link yet — checks run automatically when the developer adds one.
        </p>
      )}

      {latest && (latest.status !== "completed" || latest.id !== shown?.id) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusChip {...RUN_CHIP[latest.status]} />
          <span className="text-ink-muted">
            {latest.trigger === "new_build" ? "New staging build" : "Requested"} ·{" "}
            {relativeTime(latest.createdAt)}
          </span>
          {latest.error && <span className="text-status-negative">{latest.error}</span>}
        </div>
      )}

      {shown ? (
        <RunResults run={shown} />
      ) : (
        hasBuild &&
        !active && <p className="text-sm text-ink-muted">No checks have run on this page yet.</p>
      )}

      {hasBuild && canRun && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={run} disabled={pending || !!active}>
            <RefreshCw
              aria-hidden
              className={active ? "animate-spin motion-reduce:animate-none" : ""}
            />
            {active ? "Checking…" : "Run checks again"}
          </Button>
        </div>
      )}
      {error && data && <p className="text-sm text-status-negative">{error}</p>}
    </div>
  );
}

function RunResults({ run }: { run: CheckRunView }) {
  const count = (s: string) => run.results.filter((r) => r.status === s).length;
  const groups = CHECK_GROUPS.map((g) => ({
    group: g,
    rows: run.results.filter((r) => r.group === g),
  })).filter((g) => g.rows.length > 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusChip tone="positive" label={`${count("passed")} passed`} />
        <StatusChip tone="negative" label={`${count("failed")} failed`} />
        <StatusChip tone="unknown" label={`${count("unavailable")} unavailable`} />
        <span className="text-ink-muted">
          {run.finishedAt ? `Checked ${relativeTime(run.finishedAt)}` : ""}
        </span>
      </div>
      {run.stale && (
        <p className="rounded-lg bg-status-attention-soft px-3 py-2 text-sm">
          <span className="font-semibold">Out of date.</span> These results are for an earlier
          staging link ({run.url}); re-run on the current build.
        </p>
      )}
      {groups.map(({ group, rows }) => (
        <GroupBlock key={group} group={group} rows={rows} />
      ))}
    </div>
  );
}

function GroupBlock({ group, rows }: { group: CheckGroup; rows: CheckRunView["results"] }) {
  return (
    <div>
      <h4 className="text-sm font-semibold">{CHECK_GROUP_LABEL[group]}</h4>
      <ul className="mt-1 flex flex-col divide-y rounded-xl border">
        {rows.map((r) => (
          <li key={r.code} className="px-3 py-2 text-[13px]">
            {r.details.length > 0 ? (
              <details>
                <summary className="flex cursor-pointer list-none items-start gap-2 rounded focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none [&::-webkit-details-marker]:hidden">
                  <ResultLine r={r} expandable />
                </summary>
                <ul className="mt-1.5 ml-6 flex list-disc flex-col gap-0.5 pl-4 text-ink-muted">
                  {r.details.map((d, i) => (
                    <li key={i} className="break-all">
                      {d}
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <div className="flex items-start gap-2">
                <ResultLine r={r} expandable={false} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ResultLine({
  r,
  expandable,
}: {
  r: CheckRunView["results"][number];
  expandable: boolean;
}) {
  return (
    <>
      <ChevronRight
        aria-hidden
        className={`mt-0.5 size-4 shrink-0 text-ink-muted transition-transform [details[open]_&]:rotate-90 ${expandable ? "" : "invisible"}`}
      />
      <span className="min-w-0 flex-1">
        <span className="font-semibold">{r.label}</span>
        <span className="block break-words text-ink-muted">{r.summary}</span>
      </span>
      <StatusChip {...RESULT_CHIP[r.status]} />
    </>
  );
}
