import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ResetPasswordForm } from "@/features/auth/reset-password-form";

export const metadata: Metadata = {
  title: "Choose a new password · RuyaFlow",
  robots: { index: false },
  // The token is in the URL: never send it to other sites as a referrer.
  referrer: "no-referrer",
};

export default function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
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
  const { token, error } = await searchParams;
  // Better Auth sends ?error=INVALID_TOKEN for an expired or unknown link.
  const valid = typeof token === "string" && token.length > 0 && token.length <= 128 && !error;
  return <ResetPasswordForm token={valid ? token : null} />;
}
