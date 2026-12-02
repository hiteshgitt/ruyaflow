"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { loadMyRunningTask, pauseWorkItem } from "@/features/register/actions";
import { formatDuration, formatEstimateMinutes } from "@/lib/time";

type RunningTask = {
  workItemId: string;
  title: string;
  estimateMinutes: number | null;
  pageId: string;
  pageKey: string;
  pageName: string;
  projectId: string;
  runningSince: Date;
  activeMs: number;
};

const POLL_MS = 15_000;

/**
 * Sticky header chip: shows the caller's running task, Pause / Open, and prefixes the tab
 * title. Requests Notification permission once so in-app estimate warnings can also use the
 * browser banner when the tab is backgrounded.
 */
export function RunningTaskChip() {
  const [task, setTask] = useState<RunningTask | null>(null);
  const [displayMs, setDisplayMs] = useState(0);
  const [pending, start] = useTransition();

  const refresh = useCallback(() => {
    start(async () => {
      try {
        const r = await loadMyRunningTask();
        if (!r.ok) return;
        if (!r.data) {
          setTask(null);
          setDisplayMs(0);
          return;
        }
        const next = {
          ...r.data,
          runningSince: new Date(r.data.runningSince),
        };
        setTask(next);
        setDisplayMs(next.activeMs);
      } catch {
        // After a deploy, an old tab can hit a missing Server Action — don't break navigation.
      }
    });
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, POLL_MS);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  useEffect(() => {
    if (!task) return;
    const started = Date.now();
    const base = task.activeMs;
    const id = setInterval(() => {
      setDisplayMs(base + Math.max(0, Date.now() - started));
    }, 30_000);
    return () => clearInterval(id);
  }, [task]);

  useEffect(() => {
    if (!task) return;
    const short = task.title.length > 32 ? `${task.title.slice(0, 30)}…` : task.title;
    const previous = document.title;
    document.title = `▶ ${short} · RuyaFlow`;
    return () => {
      document.title = previous.startsWith("▶ ") ? "RuyaFlow" : previous;
    };
  }, [task]);

  useEffect(() => {
    if (!task || typeof Notification === "undefined") return;
    if (Notification.permission === "default") void Notification.requestPermission();
  }, [task]);

  if (!task) return null;

  return (
    <div className="hidden max-w-md items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs sm:flex">
      <span className="truncate font-semibold text-ink" title={`${task.pageKey} ${task.title}`}>
        <span className="text-ink-muted">{task.pageKey}</span> {task.title}
      </span>
      <span className="shrink-0 text-ink-muted tabular-nums">
        {formatDuration(displayMs)}
        {task.estimateMinutes != null && <> / {formatEstimateMinutes(task.estimateMinutes)}</>}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 shrink-0 px-2"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await pauseWorkItem(task.workItemId);
            if (r.ok) {
              setTask(null);
              setDisplayMs(0);
            } else refresh();
          })
        }
      >
        Pause
      </Button>
      <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 px-2" asChild>
        <Link href={`/projects/${task.projectId}?page=${task.pageId}`}>Open</Link>
      </Button>
    </div>
  );
}
