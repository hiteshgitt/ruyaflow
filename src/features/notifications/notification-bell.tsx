"use client";

import { Bell, Pause, Play } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { relativeTime } from "@/lib/display";
import type { MyNotifications } from "@/server/services/notifications";
import { TASK_CHANGED_EVENT } from "@/features/shell/running-task-chip";
import { pauseWork, startFromNotice } from "@/features/timer/actions";
import {
  desktopAlertState,
  disableDesktopAlerts,
  enableDesktopAlerts,
  registerServiceWorker,
} from "@/features/timer/push-client";
import { loadNotifications, markRead } from "./actions";

const POLL_MS = 60_000;

export function NotificationBell({ initial }: { initial: MyNotifications }) {
  const [data, setData] = useState(initial);
  const [, startTransition] = useTransition();
  const [alerts, setAlerts] = useState<"unsupported" | "blocked" | "on" | "off">("unsupported");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void registerServiceWorker();
    void desktopAlertState().then(setAlerts);
  }, []);

  const refresh = useCallback(() => {
    startTransition(async () => {
      const r = await loadNotifications();
      if (r.ok) setData(r.data);
    });
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, POLL_MS);
    // A timer started or paused anywhere else (floating bar, page panel) flips Start/Pause here.
    window.addEventListener(TASK_CHANGED_EVENT, refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener(TASK_CHANGED_EVENT, refresh);
    };
  }, [refresh]);

  const open = (ids: string[]) =>
    startTransition(async () => {
      await markRead(ids);
      const r = await loadNotifications();
      if (r.ok) setData(r.data);
    });

  const label = data.unread ? `Notifications, ${data.unread} unread` : "Notifications, none unread";

  return (
    <DropdownMenu onOpenChange={(o) => o && refresh()}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-9 rounded-full"
          aria-label={label}
        >
          <Bell aria-hidden className="size-4" />
          {data.unread > 0 && (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-brand-orange px-1 text-[10px] font-bold text-on-brand tabular-nums"
            >
              {data.unread > 99 ? "99+" : data.unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel className="flex items-center justify-between">
          <span className="font-semibold">Notifications</span>
          {data.unread > 0 && (
            <button
              type="button"
              className="rounded-full px-2 py-0.5 text-xs font-semibold text-brand-blue hover:bg-surface-muted"
              onClick={() => open(data.rows.filter((n) => !n.readAt).map((n) => n.id))}
            >
              Mark all read
            </button>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {data.rows.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-ink-muted">
            Nothing yet. Work handed to you and bug updates show up here.
          </p>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            {data.rows.map((n) => (
              <div key={n.id}>
                <DropdownMenuItem asChild className="items-start">
                  <Link href={n.href ?? "#"} onClick={() => !n.readAt && open([n.id])}>
                    <span
                      aria-hidden
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-brand-blue"}`}
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className={`text-sm ${n.readAt ? "font-medium" : "font-semibold"}`}>
                        {n.title}
                        {!n.readAt && <span className="sr-only"> (unread)</span>}
                      </span>
                      {n.body && <span className="truncate text-xs text-ink-muted">{n.body}</span>}
                      <span className="text-xs text-ink-muted">{relativeTime(n.createdAt)}</span>
                    </span>
                  </Link>
                </DropdownMenuItem>
                {n.startTarget && (
                  <DropdownMenuItem
                    className="ml-5 w-fit gap-1.5 rounded-full text-xs font-semibold text-brand-blue"
                    onSelect={() => {
                      const target = n.startTarget;
                      if (!target) return;
                      startTransition(async () => {
                        const r = n.running ? await pauseWork(target) : await startFromNotice(n.id);
                        setNotice(
                          r.ok ? (n.running ? "Timer paused." : "Timer started.") : r.error,
                        );
                        window.dispatchEvent(new Event(TASK_CHANGED_EVENT));
                        const fresh = await loadNotifications();
                        if (fresh.ok) setData(fresh.data);
                      });
                    }}
                  >
                    {n.running ? (
                      <>
                        <Pause aria-hidden className="size-3" />
                        Running · Pause timer
                      </>
                    ) : (
                      <>
                        <Play aria-hidden className="size-3" />
                        Start timer
                      </>
                    )}
                    <span className="sr-only"> for: {n.title}</span>
                  </DropdownMenuItem>
                )}
              </div>
            ))}
          </div>
        )}
        {notice && (
          <p role="status" className="px-3 py-1.5 text-xs font-semibold text-ink-muted">
            {notice}
          </p>
        )}
        {alerts !== "unsupported" && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-xs"
              disabled={alerts === "blocked"}
              onSelect={(ev) => {
                ev.preventDefault();
                startTransition(async () => {
                  if (alerts === "on") {
                    await disableDesktopAlerts();
                    setAlerts("off");
                    setNotice("Desktop alerts are off for this browser.");
                    return;
                  }
                  const err = await enableDesktopAlerts();
                  setNotice(err ?? "Desktop alerts are on — you'll get them with RuyaFlow closed.");
                  setAlerts(await desktopAlertState());
                });
              }}
            >
              {alerts === "on"
                ? "Desktop alerts: on · turn off"
                : alerts === "blocked"
                  ? "Desktop alerts blocked in browser settings"
                  : "Turn on desktop alerts"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
