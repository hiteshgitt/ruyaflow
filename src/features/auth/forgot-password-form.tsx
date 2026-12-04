"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";

const schema = z.object({ email: z.email("Enter a valid email") });
type Values = z.infer<typeof schema>;

/** Ask for a reset link. The answer is the same whether or not the email has an account. */
export function ForgotPasswordForm({ defaultEmail }: { defaultEmail: string }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { email: defaultEmail },
  });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit(values: Values) {
    setError(null);
    const res = await authClient.requestPasswordReset({
      email: values.email,
      redirectTo: "/reset-password",
    });
    if (res.error) {
      setError(
        res.error.status === 429
          ? "Too many attempts. Wait a minute and try again."
          : "We couldn't send the email. Try again in a moment.",
      );
      return;
    }
    setSentTo(values.email);
  }

  if (sentTo) {
    return (
      <>
        <h1 className="text-3xl font-extrabold tracking-tight">Check your email</h1>
        <p role="status" className="mt-2 text-ink-muted">
          If {sentTo} has a RuyaFlow account, we&rsquo;ve sent it a link to choose a new password.
          The link works for one hour. Check spam if it doesn&rsquo;t arrive in a few minutes.
        </p>
        <Link
          href="/login"
          className="mt-8 inline-block font-semibold underline underline-offset-4"
        >
          Back to sign in
        </Link>
      </>
    );
  }

  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight">Forgot your password?</h1>
      <p className="mt-2 text-ink-muted">
        Enter your work email and we&rsquo;ll send you a link to choose a new one.
      </p>

      <form noValidate onSubmit={form.handleSubmit(onSubmit)} className="mt-8 flex flex-col gap-5">
        <Field id="email" label="Work email" error={errors.email?.message}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? "email-error" : undefined}
            {...form.register("email")}
          />
        </Field>

        {error && (
          <p
            role="alert"
            className="rounded-lg bg-status-negative-soft px-3 py-2 text-sm font-semibold text-status-negative"
          >
            {error}
          </p>
        )}

        <Button
          type="submit"
          size="lg"
          disabled={isSubmitting}
          className="mt-2 justify-between pr-1.5"
        >
          {isSubmitting ? "Sending…" : "Send reset link"}
          <span
            aria-hidden
            className="grid size-7 place-items-center rounded-full bg-ink-inverse text-ink"
          >
            <ArrowRight className="size-4" />
          </span>
        </Button>
      </form>

      <p className="mt-6 text-sm text-ink-muted">
        Remembered it?{" "}
        <Link href="/login" className="font-semibold text-ink underline underline-offset-4">
          Sign in
        </Link>
      </p>
    </>
  );
}
