"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  desktopAlertState,
  disableDesktopAlerts,
  enableDesktopAlerts,
} from "@/features/timer/push-client";
import { authClient } from "@/lib/auth-client";

function Saved({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-1.5 text-sm font-semibold">
      <Check aria-hidden className="size-4 text-status-positive" />
      {children}
    </p>
  );
}

export function ProfileForm({ name: initial }: { name: string }) {
  const id = useId();
  const router = useRouter();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const clean = name.trim();

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!clean) return setError("Enter your name");
        if (clean.length > 80) return setError("Keep it under 80 characters");
        setError(null);
        setSaved(false);
        start(async () => {
          const r = await authClient.updateUser({ name: clean });
          if (r.error) return setError("Couldn't save. Try again.");
          setSaved(true);
          router.refresh();
        });
      }}
    >
      <Field id={`${id}-name`} label="Your name" error={error ?? undefined}>
        <Input
          id={`${id}-name`}
          value={name}
          autoComplete="name"
          maxLength={80}
          onChange={(e) => {
            setName(e.target.value);
            setSaved(false);
          }}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-name-error` : undefined}
          className="max-w-sm"
        />
      </Field>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending || clean === initial.trim()}>
          {pending ? "Saving…" : "Save name"}
        </Button>
        {saved && <Saved>Saved. Your name shows this way to your team.</Saved>}
      </div>
    </form>
  );
}

export function PasswordForm() {
  const id = useId();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  return (
    <form
      className="flex max-w-sm flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (next.length < 12) return setError("Use at least 12 characters for the new password");
        if (next !== confirm) return setError("The new passwords don't match");
        setError(null);
        setSaved(false);
        start(async () => {
          const r = await authClient.changePassword({
            currentPassword: current,
            newPassword: next,
            revokeOtherSessions: true,
          });
          if (r.error)
            return setError(
              r.error.code === "INVALID_PASSWORD"
                ? "Your current password is wrong"
                : "Couldn't change the password. Try again.",
            );
          setCurrent("");
          setNext("");
          setConfirm("");
          setSaved(true);
        });
      }}
    >
      {error && <FormAlert>{error}</FormAlert>}
      <Field id={`${id}-cur`} label="Current password">
        <PasswordInput
          id={`${id}-cur`}
          value={current}
          autoComplete="current-password"
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
      </Field>
      <Field id={`${id}-new`} label="New password (at least 12 characters)">
        <PasswordInput
          id={`${id}-new`}
          value={next}
          autoComplete="new-password"
          onChange={(e) => setNext(e.target.value)}
          required
        />
      </Field>
      <Field id={`${id}-confirm`} label="New password again">
        <PasswordInput
          id={`${id}-confirm`}
          value={confirm}
          autoComplete="new-password"
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
      </Field>
      <div className="flex flex-col gap-2">
        <Button type="submit" className="w-fit" disabled={pending}>
          {pending ? "Changing…" : "Change password"}
        </Button>
        {saved && <Saved>Password changed. Other devices were signed out.</Saved>}
      </div>
    </form>
  );
}

export function GoogleLink({ linked, available }: { linked: boolean; available: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (linked)
    return (
      <p className="flex items-center gap-1.5 text-sm font-semibold">
        <Check aria-hidden className="size-4 text-status-positive" />
        Google is connected — you can use Continue with Google.
      </p>
    );
  if (!available)
    return <p className="text-sm text-ink-muted">Google sign-in isn&rsquo;t turned on here.</p>;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-ink-muted">
        Connect the Google account with the same email to sign in with one click.
      </p>
      <Button
        type="button"
        variant="outline"
        className="w-fit"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await authClient.linkSocial({ provider: "google", callbackURL: "/settings" });
            if (r?.error)
              setError("Couldn't connect Google. Use the Google account with your RuyaFlow email.");
          })
        }
      >
        Connect Google
      </Button>
      {error && <FormAlert>{error}</FormAlert>}
    </div>
  );
}

export function DesktopAlertsSetting() {
  const [state, setState] = useState<"unsupported" | "blocked" | "on" | "off" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    void desktopAlertState().then(setState);
  }, []);

  if (state === null) return <p className="text-sm text-ink-muted">Checking this browser…</p>;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">
        {state === "on"
          ? "On in this browser: hand-overs, idle warnings and timer stops reach you over other apps, even with RuyaFlow closed."
          : state === "blocked"
            ? "Blocked in this browser. Click the lock icon in the address bar → Notifications → Allow, then refresh."
            : state === "unsupported"
              ? "This browser can't show desktop alerts."
              : "Off in this browser. You'll only see alerts while RuyaFlow is open."}
      </p>
      {(state === "on" || state === "off") && (
        <Button
          type="button"
          variant={state === "on" ? "outline" : "default"}
          className="w-fit"
          disabled={pending}
          onClick={() =>
            start(async () => {
              if (state === "on") {
                await disableDesktopAlerts();
                setMessage("Desktop alerts are off for this browser.");
              } else {
                setMessage((await enableDesktopAlerts()) ?? "Desktop alerts are on.");
              }
              setState(await desktopAlertState());
            })
          }
        >
          {state === "on" ? "Turn off desktop alerts" : "Turn on desktop alerts"}
        </Button>
      )}
      {message && (
        <p role="status" className="text-sm font-semibold text-ink-muted">
          {message}
        </p>
      )}
      <p className="text-xs text-ink-muted">
        On Linux, set <code>chrome://flags/#enable-system-notifications</code> to Disabled so alerts
        stay on screen until you click them.
      </p>
    </div>
  );
}
