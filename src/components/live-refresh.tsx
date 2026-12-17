"use client";

import { Pause, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

const INTERVAL_MS = 30_000;

function ago(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  return `${Math.round(s / 60)} min ago`;
}

/**
 * Keeps a server-rendered page current: re-fetches its data every 30 s while the tab is visible
 * (open panels and form state are kept). Shows when it last updated and can be paused.
 */
export function LiveRefresh() {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [refreshing, start] = useTransition();

  useEffect(() => {
    if (paused) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      start(() => router.refresh());
      setUpdatedAt(Date.now());
    };
    const timer = setInterval(refresh, INTERVAL_MS);
    // Coming back to the tab: catch up at once instead of waiting for the next tick.
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - updatedAt > INTERVAL_MS) refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [paused, router, updatedAt]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(tick);
  }, []);

  return (
    <div className="inline-flex items-center gap-1.5 rounded-full border bg-surface px-2.5 py-1 text-xs font-semibold">
      <span
        aria-hidden
        className={`size-2 rounded-full ${paused ? "bg-ink-muted" : "bg-status-positive motion-safe:animate-pulse"}`}
      />
      <span>
        {paused ? "Live updates paused" : "Live"}
        <span className="font-medium text-ink-muted">
          {" "}
          · {refreshing ? "updating…" : `updated ${ago(now - updatedAt)}`}
        </span>
      </span>
      <button
        type="button"
        onClick={() => setPaused((p) => !p)}
        className="ml-0.5 inline-flex size-6 items-center justify-center rounded-full hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
      >
        {paused ? (
          <Play aria-hidden className="size-3.5" />
        ) : (
          <Pause aria-hidden className="size-3.5" />
        )}
        <span className="sr-only">{paused ? "Resume live updates" : "Pause live updates"}</span>
      </button>
    </div>
  );
}
