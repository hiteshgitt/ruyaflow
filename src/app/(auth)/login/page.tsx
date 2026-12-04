import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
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
  return (
    <SignInForm
      google={googleConfigured()}
      initialError={
        error === "google"
          ? "Google sign-in didn't finish. Try again, or use your email and password."
          : null
      }
    />
  );
}
