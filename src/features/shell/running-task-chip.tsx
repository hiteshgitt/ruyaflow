"use client";

import { BellOff, ChevronDown, PictureInPicture2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { loadNotifications, markRead } from "@/features/notifications/actions";
import { sendHeartbeat } from "@/features/register/actions";
import { loadMyWork, pauseWork, startWork } from "@/features/timer/actions";
import {
  desktopAlertState,
  enableDesktopAlerts,
  showLocalNotice,
} from "@/features/timer/push-client";
import {
  HEARTBEAT_INTERVAL_MS,
  IDLE_DETECT_THRESHOLD_MS,
  formatActive,
  formatEstimateMinutes,
} from "@/lib/time";
import { cn } from "@/lib/utils";
import type { ActivitySignal, ActivitySource } from "@/server/db/schema/enums";
import type { MyWorkItem, RunningTask as ServerRunningTask } from "@/server/services/timers";

type RunningTask = Omit<ServerRunningTask, "runningSince" | "lastSignOfLife"> & {
  runningSince: Date;
};

/** Fired after Start / Pause anywhere in the app so the chip updates without waiting a minute. */
export const TASK_CHANGED_EVENT = "ruyaflow:task-changed";

/** Remind after this long of activity with nothing running, and not more often than every 30 min. */
const NUDGE_AFTER_MS = 10 * 60_000;
const NUDGE_EVERY_MS = 30 * 60_000;

/** Minimal Idle Detection API types (Chromium only; not in lib.dom yet). */
type IdleDetectorLike = EventTarget & {
  userState: "active" | "idle" | null;
  screenState: "locked" | "unlocked" | null;
  start(opts: { threshold: number; signal?: AbortSignal }): Promise<void>;
};
type IdleDetectorCtor = {
  new (): IdleDetectorLike;
  requestPermission(): Promise<"granted" | "denied">;
};
function idleDetectorApi(): IdleDetectorCtor | null {
  const api = (globalThis as { IdleDetector?: IdleDetectorCtor }).IdleDetector;
  return typeof api === "function" ? api : null;
}

/** Document Picture-in-Picture (Chromium 116+): an always-on-top mini window. */
type PipApi = { requestWindow(opts: { width: number; height: number }): Promise<Window> };
function pipApi(): PipApi | null {
  return (globalThis as { documentPictureInPicture?: PipApi }).documentPictureInPicture ?? null;
}

/** system = machine-wide idle detection on; prompt = available, not yet allowed; tab = tab input only. */
type CheckMode = "system" | "prompt" | "tab";

/** "1:05:09" — a ticking clock for the floating window. */
function clock(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

const KIND_LABEL: Record<MyWorkItem["kind"], string> = {
  stage: "Page work",
  bug: "Bug",
  task: "Task",
};

/**
 * Sticky header timer. Shows what's running (task, bug or stage work) with Pause / Switch /
 * Open, or — when nothing runs — a "Start…" list of the caller's work. While a timer runs it
 * sends a proof-of-work heartbeat every minute; it also puts the clock in the tab title,
 * turns the tab icon green, can pop out a floating always-on-top timer, and reminds the person
 * when they've been active for a while with nothing running.
 */
export function RunningTaskChip() {
  const [task, setTask] = useState<RunningTask | null>(null);
  const [base, setBase] = useState<{ ms: number; at: number }>({ ms: 0, at: 0 });
  const [now, setNow] = useState(0);
  const [work, setWork] = useState<MyWorkItem[]>([]);
  const [mode, setMode] = useState<CheckMode>("tab");
  const [nudging, setNudging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pip, setPip] = useState<Window | null>(null);
  const [pending, start] = useTransition();
  const detector = useRef<IdleDetectorLike | null>(null);
  const lastInputAt = useRef(0);
  const idleSince = useRef<number | null>(null);
  const lastNudge = useRef(0);
  const hasTask = useRef(false);
  /** The "timer stopped — no activity" notice to show as a popup, once per notice. */
  const [stopped, setStopped] = useState<{
    id: string;
    title: string;
    body: string;
    target: ServerRunningTask["target"] | null;
  } | null>(null);
  const lastTarget = useRef<ServerRunningTask["target"] | null>(null);
  /** Warning while the computer reports no activity, before the server stops the timer. */
  const [away, setAway] = useState(false);
  const warned = useRef(false);
  const shownStops = useRef(new Set<string>());
  const alerting = away || stopped !== null;
  const [alerts, setAlerts] = useState<"unsupported" | "blocked" | "on" | "off">("unsupported");
  useEffect(() => {
    void desktopAlertState().then(setAlerts);
  }, []);

  /** The timer vanished without the person pausing it: if it was the idle stop, say so. */
  const checkIdleStop = useCallback(async () => {
    const r = await loadNotifications();
    if (!r.ok) return;
    const n = r.data.rows.find(
      (x) =>
        x.kind === "timer.idle_stop" &&
        !x.readAt &&
        Date.now() - new Date(x.createdAt).getTime() < 30 * 60_000 &&
        !shownStops.current.has(x.id),
    );
    if (!n) return;
    shownStops.current.add(n.id);
    setStopped({ id: n.id, title: n.title, body: n.body ?? "", target: lastTarget.current });
    void showLocalNotice(n.title, n.body ?? "", n.href ?? "/", {
      sticky: true,
      tag: "ruyaflow-idle",
    });
  }, []);

  const signal = useCallback((): { signal: ActivitySignal; source: ActivitySource } => {
    const d = detector.current;
    if (d) {
      const active = d.userState === "active" && d.screenState !== "locked";
      return { signal: active ? "active" : "idle", source: "system" };
    }
    const recent = Date.now() - lastInputAt.current <= IDLE_DETECT_THRESHOLD_MS;
    const visible = document.visibilityState === "visible";
    return { signal: recent && visible ? "active" : "unknown", source: "tab" };
  }, []);

  const refreshWork = useCallback(async () => {
    const r = await loadMyWork();
    if (r.ok) setWork(r.data);
  }, []);

  const apply = useCallback((data: ServerRunningTask | null) => {
    if (!data) {
      setTask(null);
      hasTask.current = false;
      return;
    }
    lastTarget.current = data.target;
    setTask({ ...data, runningSince: new Date(data.runningSince) });
    setBase({ ms: data.activeMs, at: Date.now() });
    hasTask.current = true;
    idleSince.current = null;
    setNudging(false);
  }, []);

  const beat = useCallback(() => {
    start(async () => {
      try {
        const s = signal();
        const r = await sendHeartbeat(s);
        if (!r.ok) return;
        const hadTask = hasTask.current;
        apply(r.data);
        if (hadTask && !r.data) void checkIdleStop();
        // Away from the computer with a timer running: warn once per idle spell.
        if (r.data && s.signal === "idle") {
          setAway(true);
          if (!warned.current) {
            warned.current = true;
            void showLocalNotice(
              "Are you still working?",
              `No activity on your computer. Your timer on ${r.data.pageKey} stops after ${r.data.idleStopMinutes} min with no activity.`,
              `/projects/${r.data.projectId}?page=${r.data.pageId}`,
              { sticky: true, tag: "ruyaflow-idle" },
            );
          }
        } else {
          setAway(false);
          warned.current = false;
        }
        // "Forgot to start": active for a while, work assigned, nothing running.
        if (!r.data && s.signal === "active") {
          const t = Date.now();
          idleSince.current ??= t;
          if (t - idleSince.current >= NUDGE_AFTER_MS && t - lastNudge.current >= NUDGE_EVERY_MS) {
            const list = await loadMyWork();
            if (list.ok && list.data.length > 0) {
              setWork(list.data);
              lastNudge.current = t;
              setNudging(true);
              void showLocalNotice(
                "No timer running",
                `You've been working ${Math.round((t - idleSince.current) / 60_000)} min without a timer. Start one for ${list.data[0]?.title ?? "your work"}?`,
              );
            }
          }
        } else if (!r.data) {
          idleSince.current = null;
        }
      } catch {
        // After a deploy, an old tab can hit a missing Server Action — don't break navigation.
      }
    });
  }, [signal, apply, checkIdleStop]);

  // Heartbeat loop. Background tabs are throttled to about one timer a minute, which the
  // server allows for (HEARTBEAT_MAX_GAP_MS), so this keeps running when the tab is hidden.
  useEffect(() => {
    beat();
    const first = setTimeout(() => void refreshWork(), 0);
    const t = setInterval(beat, HEARTBEAT_INTERVAL_MS);
    const changed = () => {
      beat();
      void refreshWork();
    };
    window.addEventListener("focus", beat);
    window.addEventListener(TASK_CHANGED_EVENT, changed);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      window.removeEventListener("focus", beat);
      window.removeEventListener(TASK_CHANGED_EVENT, changed);
    };
  }, [beat, refreshWork]);

  // One-second tick for the clocks (cheap; only text changes).
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Tab-level input, used when machine-wide idle detection isn't available or allowed.
  useEffect(() => {
    const mark = () => {
      lastInputAt.current = Date.now();
    };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "scroll"] as const;
    for (const e of events) window.addEventListener(e, mark, { passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, mark);
    };
  }, []);

  const startDetector = useCallback(async () => {
    const Api = idleDetectorApi();
    if (!Api || detector.current) return;
    try {
      const d = new Api();
      await d.start({ threshold: IDLE_DETECT_THRESHOLD_MS });
      detector.current = d;
      setMode("system");
    } catch {
      setMode("tab");
    }
  }, []);

  // Use idle detection silently if already allowed; otherwise offer a button (needs a click).
  useEffect(() => {
    if (!idleDetectorApi() || !navigator.permissions) return;
    let live = true;
    navigator.permissions
      .query({ name: "idle-detection" as PermissionName })
      .then((p) => {
        if (!live) return;
        if (p.state === "granted") void startDetector();
        else if (p.state === "prompt") setMode("prompt");
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [startDetector]);

  const elapsed = task ? base.ms + Math.max(0, (now || base.at) - base.at) : 0;
  const minuteKey = Math.floor(elapsed / 60_000);

  // Clock in the tab title, so it's visible from any other tab.
  useEffect(() => {
    if (!task) return;
    const short = task.title.length > 28 ? `${task.title.slice(0, 26)}…` : task.title;
    const h = Math.floor(minuteKey / 60);
    const m = String(minuteKey % 60).padStart(2, "0");
    const previous = document.title;
    document.title = `▶ ${h}:${m} ${short} · RuyaFlow`;
    return () => {
      document.title = previous.startsWith("▶ ") ? "RuyaFlow" : previous;
    };
  }, [task, minuteKey]);

  // Tab icon: green play dot while a timer runs, orange dot while reminding.
  useEffect(() => {
    const state = alerting ? "nudge" : task ? "running" : nudging ? "nudge" : null;
    if (!state) return;
    const link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
    if (!link) return;
    const original = link.href;
    const css = getComputedStyle(document.documentElement);
    const fill =
      css.getPropertyValue(state === "running" ? "--brand-green" : "--brand-orange").trim() ||
      "currentColor";
    const ink = css.getPropertyValue("--ink").trim() || "black";
    const svg =
      state === "running"
        ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="${fill}"/><path d="M12 9l11 7-11 7z" fill="${ink}"/></svg>`
        : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="${fill}"/><rect x="14" y="7" width="4" height="12" rx="2" fill="${ink}"/><circle cx="16" cy="24" r="2.4" fill="${ink}"/></svg>`;
    link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    return () => {
      link.href = original;
    };
  }, [task, nudging, alerting]);

  // Blink the tab title while away or after an idle stop, so it shows from any other tab.
  useEffect(() => {
    if (!alerting) return;
    const original = document.title;
    const text = stopped ? "⏹ Timer stopped" : "⚠ Are you still working?";
    let on = false;
    const id = setInterval(() => {
      on = !on;
      document.title = on ? text : original;
    }, 1000);
    return () => {
      clearInterval(id);
      document.title = original;
    };
  }, [alerting, stopped]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    // Inside the click, so the browser shows its prompt: turns on desktop alerts (over other apps
    // and browsers, even with RuyaFlow closed) the first time someone starts or pauses a timer.
    if (alerts === "off")
      void enableDesktopAlerts().then(async () => setAlerts(await desktopAlertState()));
    start(async () => {
      setError(null);
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      window.dispatchEvent(new Event(TASK_CHANGED_EVENT));
    });
  };

  const pause = () => run(() => pauseWork());
  const startOn = (w: MyWorkItem) => run(() => startWork(w.target));

  const openFloating = async () => {
    const api = pipApi();
    if (!api || pip) return;
    try {
      const win = await api.requestWindow({ width: 340, height: 220 });
      // Carry the app's styles and theme into the floating window.
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          const style = win.document.createElement("style");
          style.textContent = Array.from(sheet.cssRules)
            .map((r) => r.cssText)
            .join("\n");
          win.document.head.appendChild(style);
        } catch {
          if (sheet.href) {
            const link = win.document.createElement("link");
            link.rel = "stylesheet";
            link.href = sheet.href;
            win.document.head.appendChild(link);
          }
        }
      }
      win.document.documentElement.className = document.documentElement.className;
      win.document.body.className = `${document.body.className} bg-canvas text-ink`;
      win.document.title = "RuyaFlow timer";
      win.addEventListener("pagehide", () => setPip(null));
      setPip(win);
    } catch {
      setError("Couldn't open the floating timer in this browser.");
    }
  };

  const others = task
    ? work.filter((w) => JSON.stringify(w.target) !== JSON.stringify(task.target))
    : work;

  const workMenu = (label: string) => (
    <DropdownMenu onOpenChange={(o) => o && void refreshWork()}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 gap-1 px-2">
          {label}
          <ChevronDown aria-hidden className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel>{task ? "Switch to" : "Start a timer on"}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {others.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-ink-muted">
            Nothing else is assigned to you right now.
          </p>
        ) : (
          others.map((w) => (
            <DropdownMenuItem
              key={JSON.stringify(w.target)}
              disabled={!!w.blockedReason || pending}
              onSelect={() => startOn(w)}
              className="flex flex-col items-start gap-0.5"
            >
              <span className="text-sm font-semibold">{w.title}</span>
              <span className="text-xs text-ink-muted">
                {KIND_LABEL[w.kind]} · {w.pageKey}
                {w.blockedReason ? ` · ${w.blockedReason}` : ""}
              </span>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const floatingButton = pipApi() ? (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 shrink-0 px-2"
      onClick={() => void openFloating()}
      aria-label="Open floating timer (stays on top of other apps)"
      title="Floating timer — stays on top of your editor or design tool"
    >
      <PictureInPicture2 aria-hidden className="size-3.5" />
    </Button>
  ) : null;

  // Without desktop alerts, warnings only show inside this tab — keep that visible.
  const alertsButton =
    alerts === "off" || alerts === "blocked" ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 shrink-0 gap-1 px-2 text-status-negative"
        title={
          alerts === "blocked"
            ? "Notifications are blocked: click the lock icon in the address bar → Notifications → Allow, then refresh."
            : "Get idle warnings and hand-overs on your desktop, even in other apps or with RuyaFlow closed."
        }
        disabled={alerts === "blocked"}
        onClick={() =>
          void enableDesktopAlerts().then(async (err) => {
            setError(err);
            setAlerts(await desktopAlertState());
          })
        }
      >
        <BellOff aria-hidden className="size-3.5" />
        {alerts === "blocked" ? "Alerts blocked" : "Turn on alerts"}
      </Button>
    ) : null;

  const floating = pip
    ? createPortal(
        <div className="flex h-full flex-col gap-3 p-4 text-sm">
          {away && task && (
            <div role="alert" className="rounded-xl bg-status-attention-soft p-3">
              <p className="font-bold">Are you still working?</p>
              <p className="text-xs">
                No activity on your computer. This timer stops after {task.idleStopMinutes} min with
                no activity.
              </p>
              <Button type="button" size="sm" className="mt-2 h-7" onClick={() => setAway(false)}>
                I&rsquo;m working
              </Button>
            </div>
          )}
          {stopped && !task && (
            <div role="alert" className="rounded-xl bg-status-negative-soft p-3">
              <p className="font-bold">{stopped.title}</p>
              <p className="text-xs">{stopped.body}</p>
              {stopped.target && (
                <Button
                  type="button"
                  size="sm"
                  className="mt-2 h-7"
                  disabled={pending}
                  onClick={() => {
                    const target = stopped.target;
                    void markRead([stopped.id]);
                    setStopped(null);
                    if (target) run(() => startWork(target));
                  }}
                >
                  I&rsquo;m back · restart timer
                </Button>
              )}
            </div>
          )}
          {task ? (
            <>
              <div className="min-w-0">
                <p className="truncate text-xs text-ink-muted">
                  {task.pageKey} · {task.pageName}
                </p>
                <p className="truncate font-bold">{task.title}</p>
              </div>
              <p className="text-3xl font-extrabold tabular-nums" aria-live="off">
                {clock(elapsed)}
                {task.estimateMinutes != null && (
                  <span className="ml-2 text-sm font-semibold text-ink-muted">
                    / {formatEstimateMinutes(task.estimateMinutes)}
                  </span>
                )}
              </p>
              <div className="flex gap-2">
                <Button type="button" size="sm" disabled={pending} onClick={pause}>
                  Pause
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="font-bold">No timer running</p>
              <ul className="flex flex-col gap-1.5 overflow-y-auto">
                {work.slice(0, 4).map((w) => (
                  <li key={JSON.stringify(w.target)} className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0 px-2"
                      disabled={!!w.blockedReason || pending}
                      onClick={() => startOn(w)}
                    >
                      Start
                    </Button>
                    <span className="truncate text-xs">
                      <span className="text-ink-muted">{w.pageKey}</span> {w.title}
                    </span>
                  </li>
                ))}
                {work.length === 0 && (
                  <li className="text-xs text-ink-muted">Nothing is assigned to you right now.</li>
                )}
              </ul>
            </>
          )}
          {error && <p className="text-xs font-semibold text-status-negative">{error}</p>}
        </div>,
        pip.document.body,
      )
    : null;

  const stopDialog = (
    <Dialog
      open={stopped !== null}
      onOpenChange={(o) => {
        if (o || !stopped) return;
        void markRead([stopped.id]);
        setStopped(null);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{stopped?.title ?? "Timer stopped"}</DialogTitle>
          <DialogDescription>{stopped?.body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (stopped) void markRead([stopped.id]);
              setStopped(null);
            }}
          >
            OK
          </Button>
          {stopped?.target && (
            <Button
              type="button"
              onClick={() => {
                const target = stopped.target;
                void markRead([stopped.id]);
                setStopped(null);
                if (!target) return;
                start(async () => {
                  const r = await startWork(target);
                  if (!r.ok) setError(r.error);
                  window.dispatchEvent(new Event(TASK_CHANGED_EVENT));
                });
              }}
            >
              I&rsquo;m back · restart timer
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  const awayDialog = (
    <Dialog open={away && task !== null} onOpenChange={(o) => !o && setAway(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Are you still working?</DialogTitle>
          <DialogDescription>
            Your computer reports no keyboard or mouse activity. Your timer on {task?.pageKey}{" "}
            {task?.title} stops by itself after {task?.idleStopMinutes ?? 30} min with no activity,
            and the away time isn&rsquo;t counted.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setAway(false);
              start(async () => {
                const r = await pauseWork();
                if (!r.ok) setError(r.error);
                window.dispatchEvent(new Event(TASK_CHANGED_EVENT));
              });
            }}
          >
            Pause timer
          </Button>
          <Button type="button" onClick={() => setAway(false)}>
            I&rsquo;m working
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  if (!task) {
    if (work.length === 0)
      return (
        <>
          {floating}
          {stopDialog}
        </>
      );
    return (
      <>
        <div
          className={cn(
            "hidden items-center gap-1 rounded-full border px-3 py-1 text-xs sm:flex",
            nudging
              ? "border-status-attention bg-status-attention-soft"
              : "border-border bg-surface",
          )}
        >
          <span className="font-semibold text-ink-muted">
            {nudging ? "No timer running — start one?" : "No timer running"}
          </span>
          {workMenu("Start")}
          {floatingButton}
          {alertsButton}
        </div>
        {error && (
          <span
            role="alert"
            className="hidden text-xs font-semibold text-status-negative sm:inline"
          >
            {error}
          </span>
        )}
        {floating}
        {stopDialog}
      </>
    );
  }

  return (
    <>
      <div className="hidden max-w-2xl items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-xs sm:flex">
        <span className="truncate font-semibold text-ink" title={`${task.pageKey} ${task.title}`}>
          <span className="text-ink-muted">{task.pageKey}</span> {task.title}
        </span>
        <span className="shrink-0 text-ink-muted tabular-nums">
          {formatActive(elapsed)}
          {task.estimateMinutes != null && <> / {formatEstimateMinutes(task.estimateMinutes)}</>}
        </span>
        {mode === "prompt" ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 px-2"
            title="Lets RuyaFlow see whether you're at your computer (not what you do), so time spent in your editor or design tool counts as verified."
            onClick={async () => {
              const Api = idleDetectorApi();
              if (!Api) return;
              const res = await Api.requestPermission().catch(() => "denied" as const);
              if (res === "granted") await startDetector();
              else setMode("tab");
            }}
          >
            Turn on activity check
          </Button>
        ) : (
          <span
            className="shrink-0 text-ink-muted"
            title={
              mode === "system"
                ? "Keyboard or mouse activity on this computer verifies your time."
                : "Only activity in a RuyaFlow tab can be verified in this browser; other time stays unverified."
            }
          >
            {mode === "system" ? "Activity checked" : "Tab-only check"}
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 px-2"
          disabled={pending}
          onClick={pause}
        >
          Pause
        </Button>
        {workMenu("Switch")}
        {floatingButton}
        {alertsButton}
        <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 px-2" asChild>
          <Link href={`/projects/${task.projectId}?page=${task.pageId}`}>Open</Link>
        </Button>
      </div>
      {error && (
        <span role="alert" className="hidden text-xs font-semibold text-status-negative sm:inline">
          {error}
        </span>
      )}
      {floating}
      {awayDialog}
    </>
  );
}
