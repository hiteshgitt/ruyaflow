import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ForgotPasswordForm } from "@/features/auth/forgot-password-form";

export const metadata: Metadata = {
  title: "Forgot password · RuyaFlow",
  robots: { index: false },
};

export default function ForgotPasswordPage({ searchParams }: PageProps<"/forgot-password">) {
  return (
    <Suspense fallback={<Skeleton className="h-72 rounded-2xl" />}>
      <Form searchParams={searchParams} />
    </Suspense>
  );
}

async function Form({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { email } = await searchParams;
  return <ForgotPasswordForm defaultEmail={typeof email === "string" ? email.slice(0, 254) : ""} />;
}
