import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ConfirmEmailPanel } from "@/features/auth/confirm-email-panel";
import { SignInForm } from "@/features/auth/sign-in-form";
import { googleConfigured } from "@/server/auth";

export const metadata: Metadata = { title: "Sign in · RuyaFlow" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <Suspense fallback={<SignInForm />}>
      <Login searchParams={searchParams} />
    </Suspense>
  );
}

/** Read per request, so turning Google on or off needs only a restart. */
async function Login({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const { error } = await searchParams;
  const codes = Array.isArray(error) ? error : error ? [error] : [];
  // Google refused to join an unconfirmed account: explain and offer the link right here.
  if (codes.some((c) => c.includes("account_not_linked")))
    return (
      <>
        <ConfirmEmailPanel />
        <SignInForm google={googleConfigured()} />
      </>
    );
  return <SignInForm google={googleConfigured()} initialError={googleError(codes)} />;
}

/** Better Auth adds its own error code to our error URL; explain the ones people can act on. */
function googleError(codes: string[]): string | null {
  if (codes.length === 0) return null;
  return "Google sign-in didn't finish. Try again, or use your email and password.";
}
