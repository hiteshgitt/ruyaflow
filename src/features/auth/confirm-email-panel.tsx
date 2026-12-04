"use client";

import { MailCheck } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

/**
 * Shown after Google sign-in was refused because the email's RuyaFlow account never confirmed
 * its address. Sends the confirmation link; the answer never says whether the account exists.
 */
export function ConfirmEmailPanel() {
  const id = useId();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  async function send() {
    if (!valid) return;
    setState("sending");
    const res = await authClient.sendVerificationEmail({
      email: email.trim(),
      callbackURL: "/projects",
    });
    setState(res.error ? "error" : "sent");
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mt-6 flex flex-col gap-3 rounded-2xl border bg-status-attention-soft p-4"
    >
      <h2 id={`${id}-title`} className="flex items-center gap-2 text-sm font-bold">
        <MailCheck aria-hidden className="size-4" />
        Confirm your email to use Google sign-in
      </h2>
      <p className="text-sm">
        Your Google email already has a RuyaFlow account, but that account hasn&rsquo;t confirmed
        its email yet. For your safety we only connect Google to a confirmed account. Send yourself
        the confirmation link, click it, then choose{" "}
        <strong className="font-semibold">Continue with Google</strong> again. You&rsquo;ll keep the
        same account and access; no new invite is needed.
      </p>
      {state === "sent" ? (
        <p role="status" className="text-sm font-semibold">
          If {email.trim()} has a RuyaFlow account, the confirmation link is on its way. Check spam
          if it doesn&rsquo;t arrive in a few minutes.
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-56 flex-1 flex-col gap-1.5">
            <Label htmlFor={`${id}-email`}>Your Google email</Label>
            <Input
              id={`${id}-email`}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="bg-surface"
            />
          </div>
          <Button type="button" onClick={send} disabled={!valid || state === "sending"}>
            {state === "sending" ? "Sending…" : "Send confirmation link"}
          </Button>
        </div>
      )}
      {state === "error" && (
        <p role="alert" className="text-sm font-semibold text-status-negative">
          We couldn&rsquo;t send it just now. Wait a minute and try again.
        </p>
      )}
      <p className="text-xs text-ink-muted">
        Or sign in below with your email and password as usual.
      </p>
    </section>
  );
}
