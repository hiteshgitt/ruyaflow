import { eq, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { AcceptInvitation } from "@/features/auth/accept-invitation";
import { auth, googleConfigured } from "@/server/auth";
import { db } from "@/server/db";
import { user } from "@/server/db/schema";
import { previewInvitation } from "@/server/services/team";

export const metadata: Metadata = { title: "Join your team · RuyaFlow", robots: { index: false } };

export default function AcceptInvitationPage({ params }: PageProps<"/accept-invitation/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-72 rounded-2xl" />}>
      <Invitation params={params} />
    </Suspense>
  );
}

async function Invitation({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const invite = id.length <= 64 ? await previewInvitation(id) : null;
  if (!invite) {
    return (
      <Dead
        title="Invitation not found"
        body="The link may be mistyped. Ask whoever invited you to send it again."
      />
    );
  }
  if (invite.state !== "pending") {
    const body: Record<string, string> = {
      accepted: "This invitation was already accepted. Sign in to continue.",
      canceled: "This invitation was canceled. Ask your project manager for a new one.",
      rejected: "This invitation was declined.",
      expired: "This invitation expired. Ask your project manager to invite you again.",
    };
    return (
      <Dead
        title="This invitation can’t be used"
        body={body[invite.state] ?? body.canceled ?? ""}
      />
    );
  }

  const session = await auth.api.getSession({ headers: await headers() });
  const existing = await db.query.user.findFirst({
    columns: { id: true },
    where: eq(sql`lower(${user.email})`, invite.email.toLowerCase()),
  });
  return (
    <AcceptInvitation
      invitation={{
        id: invite.id,
        email: invite.email,
        role: invite.role,
        orgName: invite.orgName,
        organizationId: invite.organizationId,
      }}
      signedInAs={session?.user.email ?? null}
      emailVerified={session?.user.emailVerified ?? false}
      hasAccount={!!existing}
      google={googleConfigured()}
    />
  );
}

function Dead({ title, body }: { title: string; body: string }) {
  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight">{title}</h1>
      <p className="mt-2 text-ink-muted">{body}</p>
      <a href="/login" className="mt-8 inline-block font-semibold underline underline-offset-4">
        Go to sign in
      </a>
    </>
  );
}
