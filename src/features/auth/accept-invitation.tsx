"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { RoleCapabilities } from "@/components/role-capabilities";
import { roleLabel } from "@/lib/roles";
import { SignInForm } from "./sign-in-form";

type Invitation = {
  id: string;
  email: string;
  role: string | null;
  orgName: string;
  organizationId: string;
};

export function AcceptInvitation({
  invitation,
  signedInAs,
  emailVerified,
  hasAccount,
  google = false,
}: {
  google?: boolean;
  invitation: Invitation;
  signedInAs: string | null;
  emailVerified: boolean;
  hasAccount: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const callbackURL = `/accept-invitation/${invitation.id}`;
  const mismatch =
    signedInAs !== null && signedInAs.toLowerCase() !== invitation.email.toLowerCase();

  async function accept() {
    setError(null);
    setBusy(true);
    const res = await authClient.organization.acceptInvitation({ invitationId: invitation.id });
    if (res.error) {
      setBusy(false);
      if (
        res.error.code === "EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION"
      ) {
        // Fresh sign-ups land here; re-render as signed in so the verify step shows.
        router.refresh();
        return;
      }
      setError(res.error.message ?? "Couldn’t accept the invitation. Try again.");
      return;
    }
    await authClient.organization.setActive({ organizationId: invitation.organizationId });
    router.replace("/projects");
    router.refresh();
  }

  async function resend() {
    if (!signedInAs) return;
    setError(null);
    setBusy(true);
    const res = await authClient.sendVerificationEmail({ email: signedInAs, callbackURL });
    setBusy(false);
    if (res.error) {
      setError(res.error.message ?? "Couldn’t send the email. Try again.");
      return;
    }
    setSent(true);
  }

  const intro = (
    <div className="mb-8 rounded-2xl border bg-surface p-5">
      <p className="text-sm text-ink-muted">You&rsquo;re invited to join</p>
      <p className="mt-1 text-xl font-extrabold tracking-tight">{invitation.orgName}</p>
      <p className="mt-2 inline-flex rounded-full bg-brand-yellow px-3 py-1 text-xs font-bold text-on-brand">
        as {roleLabel(invitation.role)}
      </p>
      <div className="mt-4">
        <RoleCapabilities role={invitation.role} heading="What you'll be able to do:" />
      </div>
    </div>
  );

  if (signedInAs === null) {
    return (
      <>
        {intro}
        <SignInForm
          invite={{ email: invitation.email, hasAccount, callbackURL, onAuthenticated: accept }}
          google={google}
        />
        {error && (
          <div className="mt-4">
            <FormAlert>{error}</FormAlert>
          </div>
        )}
      </>
    );
  }

  if (mismatch) {
    return (
      <>
        {intro}
        <h1 className="text-2xl font-extrabold tracking-tight">Wrong account</h1>
        <p className="mt-2 text-ink-muted">
          You&rsquo;re signed in as <strong className="text-ink">{signedInAs}</strong>, but this
          invitation is for <strong className="text-ink">{invitation.email}</strong>.
        </p>
        <Button
          variant="outline"
          className="mt-6"
          onClick={async () => {
            await authClient.signOut();
            router.refresh();
          }}
        >
          Sign out and switch account
        </Button>
      </>
    );
  }

  if (!emailVerified) {
    return (
      <>
        {intro}
        <h1 className="text-2xl font-extrabold tracking-tight">Confirm your email</h1>
        <p className="mt-2 text-ink-muted">
          Before you can join, confirm that <strong className="text-ink">{signedInAs}</strong> is
          yours. Open the link we email you and you&rsquo;ll come straight back here.
        </p>
        {sent && (
          <p role="status" className="mt-4 text-sm font-semibold">
            Sent. Check your inbox (and spam folder).
          </p>
        )}
        {error && (
          <div className="mt-4">
            <FormAlert>{error}</FormAlert>
          </div>
        )}
        <Button size="lg" className="mt-6 w-full" onClick={resend} disabled={busy}>
          {busy ? "Sending…" : sent ? "Send it again" : "Send verification email"}
        </Button>
      </>
    );
  }

  return (
    <>
      {intro}
      <h1 className="text-2xl font-extrabold tracking-tight">Join {invitation.orgName}</h1>
      <p className="mt-2 text-ink-muted">Signed in as {signedInAs}.</p>
      {error && (
        <div className="mt-4">
          <FormAlert>{error}</FormAlert>
        </div>
      )}
      <Button
        size="lg"
        className="mt-6 w-full justify-between pr-1.5"
        onClick={accept}
        disabled={busy}
      >
        Accept invitation
        <span
          aria-hidden
          className="grid size-7 place-items-center rounded-full bg-ink-inverse text-ink"
        >
          <ArrowRight className="size-4" />
        </span>
      </Button>
    </>
  );
}
