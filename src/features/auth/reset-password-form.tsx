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

const schema = z
  .object({
    // Mirrors the server's Better Auth minPasswordLength.
    password: z.string().min(12, "Use at least 12 characters"),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, {
    path: ["confirm"],
    message: "The passwords don't match",
  });
type Values = z.infer<typeof schema>;

/** Set a new password from the emailed link. A bad or used link offers to send a new one. */
export function ResetPasswordForm({ token }: { token: string | null }) {
  const [done, setDone] = useState(false);
  const [expired, setExpired] = useState(token === null);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { password: "", confirm: "" },
  });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit(values: Values) {
    if (!token) return;
    setError(null);
    const res = await authClient.resetPassword({ newPassword: values.password, token });
    if (res.error) {
      if (res.error.code === "INVALID_TOKEN") setExpired(true);
      else setError(res.error.message ?? "Something went wrong. Try again.");
      return;
    }
    setDone(true);
  }

  if (expired) {
    return (
      <>
        <h1 className="text-3xl font-extrabold tracking-tight">This link can&rsquo;t be used</h1>
        <p className="mt-2 text-ink-muted">
          Reset links work once and for one hour. Ask for a new one.
        </p>
        <Link
          href="/forgot-password"
          className="mt-8 inline-block font-semibold underline underline-offset-4"
        >
          Send a new link
        </Link>
      </>
    );
  }

  if (done) {
    return (
      <>
        <h1 className="text-3xl font-extrabold tracking-tight">Password changed</h1>
        <p role="status" className="mt-2 text-ink-muted">
          You&rsquo;ve been signed out on every device. Sign in with your new password.
        </p>
        <Link
          href="/login"
          className="mt-8 inline-block font-semibold underline underline-offset-4"
        >
          Go to sign in
        </Link>
      </>
    );
  }

  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight">Choose a new password</h1>
      <p className="mt-2 text-ink-muted">Use at least 12 characters.</p>

      <form noValidate onSubmit={form.handleSubmit(onSubmit)} className="mt-8 flex flex-col gap-5">
        <Field id="password" label="New password" error={errors.password?.message}>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            aria-invalid={!!errors.password}
            aria-describedby={errors.password ? "password-error" : undefined}
            {...form.register("password")}
          />
        </Field>
        <Field id="confirm" label="Repeat new password" error={errors.confirm?.message}>
          <Input
            id="confirm"
            type="password"
            autoComplete="new-password"
            aria-invalid={!!errors.confirm}
            aria-describedby={errors.confirm ? "confirm-error" : undefined}
            {...form.register("confirm")}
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
          {isSubmitting ? "Saving…" : "Save new password"}
          <span
            aria-hidden
            className="grid size-7 place-items-center rounded-full bg-ink-inverse text-ink"
          >
            <ArrowRight className="size-4" />
          </span>
        </Button>
      </form>
    </>
  );
}
