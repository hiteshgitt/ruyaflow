"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/password-input";
import { Field } from "@/components/field";
import { authClient } from "@/lib/auth-client";
import { GoogleButton } from "./google-button";

const schema = z
  .object({
    mode: z.enum(["sign-in", "sign-up"]),
    name: z.string().trim(),
    email: z.email("Enter a valid email"),
    password: z.string().min(1, "Enter your password"),
  })
  .superRefine((v, ctx) => {
    if (v.mode !== "sign-up") return;
    if (!v.name) ctx.addIssue({ code: "custom", path: ["name"], message: "Enter your name" });
    // Mirrors the server's Better Auth minPasswordLength.
    if (v.password.length < 12)
      ctx.addIssue({ code: "custom", path: ["password"], message: "Use at least 12 characters" });
  });
type Values = z.infer<typeof schema>;

type Props = {
  /** Show "Continue with Google" (the server has a Google OAuth client). */
  google?: boolean;
  /** An error to show on arrival, e.g. after a failed Google sign-in. */
  initialError?: string | null;
  /** Invitation flow: email is fixed to the invited address and success hands off to the caller. */
  invite?: {
    email: string;
    hasAccount: boolean;
    callbackURL: string;
    onAuthenticated: () => Promise<void>;
  };
};

export function SignInForm({ invite, google = false, initialError = null }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(initialError);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      mode: invite && !invite.hasAccount ? "sign-up" : "sign-in",
      email: invite?.email ?? "",
      password: "",
      name: "",
    },
  });
  const mode = useWatch({ control: form.control, name: "mode" });
  const email = useWatch({ control: form.control, name: "email" });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit(values: Values) {
    setError(null);
    const res =
      values.mode === "sign-in"
        ? await authClient.signIn.email({ email: values.email, password: values.password })
        : await authClient.signUp.email({
            email: values.email,
            password: values.password,
            name: values.name,
            // Where the email-verification link lands.
            callbackURL: invite?.callbackURL ?? "/projects",
          });
    if (res.error) {
      setError(res.error.message ?? "Something went wrong. Try again.");
      return;
    }
    if (invite) return invite.onAuthenticated();
    router.replace(values.mode === "sign-in" ? "/projects" : "/onboarding");
    router.refresh();
  }

  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight">
        {mode === "sign-in" ? "Welcome back" : "Create your account"}
      </h1>
      <p className="mt-2 text-ink-muted">
        {invite
          ? `Use ${invite.email} — the address the invitation was sent to.`
          : mode === "sign-in"
            ? "Sign in to your delivery workspace."
            : "Then set up your agency workspace."}
      </p>

      {google && (
        <GoogleButton
          callbackURL={invite?.callbackURL ?? "/projects"}
          newUserCallbackURL={invite?.callbackURL ?? "/onboarding"}
        />
      )}
      <form
        noValidate
        onSubmit={form.handleSubmit(onSubmit)}
        className={`${google ? "mt-4" : "mt-8"} flex flex-col gap-5`}
      >
        {mode === "sign-up" && (
          <Field id="name" label="Name" error={errors.name?.message}>
            <Input
              id="name"
              autoComplete="name"
              aria-invalid={!!errors.name}
              aria-describedby={errors.name ? "name-error" : undefined}
              {...form.register("name")}
            />
          </Field>
        )}
        <Field id="email" label="Work email" error={errors.email?.message}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            readOnly={!!invite}
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? "email-error" : undefined}
            {...form.register("email")}
          />
        </Field>
        <Field id="password" label="Password" error={errors.password?.message}>
          <PasswordInput
            id="password"
            autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
            aria-invalid={!!errors.password}
            aria-describedby={errors.password ? "password-error" : undefined}
            {...form.register("password")}
          />
        </Field>
        {mode === "sign-in" && (!invite || invite.hasAccount) && (
          <Link
            href={`/forgot-password${email ? `?email=${encodeURIComponent(email)}` : ""}`}
            className="-mt-3 self-end text-sm font-semibold text-ink underline underline-offset-4"
          >
            Forgot password?
          </Link>
        )}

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
          {mode === "sign-in" ? "Sign in" : "Create account"}
          <span
            aria-hidden
            className="grid size-7 place-items-center rounded-full bg-ink-inverse text-ink"
          >
            <ArrowRight className="size-4" />
          </span>
        </Button>
      </form>

      <p className="mt-6 text-sm text-ink-muted">
        {mode === "sign-in" ? "New to RuyaFlow?" : "Already have an account?"}{" "}
        <button
          type="button"
          className="font-semibold text-ink underline underline-offset-4"
          onClick={() => {
            setError(null);
            form.clearErrors();
            form.setValue("mode", mode === "sign-in" ? "sign-up" : "sign-in");
          }}
        >
          {mode === "sign-in" ? "Create an account" : "Sign in"}
        </button>
      </p>
    </>
  );
}
