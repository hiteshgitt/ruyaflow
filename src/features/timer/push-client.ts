"use client";

import { subscribePush, unsubscribePush } from "./actions";

/** Browser side of desktop notifications: service worker + Web Push subscription. */

export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window &&
    !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  );
}

export async function registerServiceWorker() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  } catch {
    return null;
  }
}

function keyBytes(base64url: string) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Ask permission (needs a click) and subscribe this browser. Returns a user-facing error or null. */
export async function enableDesktopAlerts(): Promise<string | null> {
  if (!pushSupported()) return "This browser can't show desktop alerts.";
  const permission = await Notification.requestPermission();
  if (permission !== "granted")
    return "Alerts are blocked for this site. Allow notifications in the browser's site settings.";
  const reg = await registerServiceWorker();
  if (!reg) return "Couldn't set up desktop alerts in this browser.";
  await navigator.serviceWorker.ready;
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(key),
    }));
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth)
    return "Couldn't set up desktop alerts in this browser.";
  const r = await subscribePush({
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    userAgent: navigator.userAgent,
  });
  return r.ok ? null : r.error;
}

export async function disableDesktopAlerts() {
  const reg = await navigator.serviceWorker?.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await unsubscribePush(sub.endpoint);
  await sub.unsubscribe();
}

/** This browser's current state, without prompting. */
export async function desktopAlertState(): Promise<"unsupported" | "blocked" | "on" | "off"> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

/** A local desktop notice (used for "no timer running" reminders). Falls back silently. */
/**
 * A system notification from the open page. With `sticky`, it stays on screen (over any app)
 * until the person clicks or closes it; clicking brings the RuyaFlow tab to the front.
 */
export async function showLocalNotice(
  title: string,
  body: string,
  href = "/",
  opts: { sticky?: boolean; tag?: string } = {},
) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const options = {
    body,
    tag: opts.tag ?? "ruyaflow-reminder",
    requireInteraction: opts.sticky ?? false,
    renotify: !!opts.sticky,
    data: { href },
  };
  const reg = await navigator.serviceWorker?.getRegistration("/");
  if (reg) {
    await reg.showNotification(title, options);
    return;
  }
  const n = new Notification(title, options);
  n.onclick = () => {
    window.focus();
    n.close();
  };
}
