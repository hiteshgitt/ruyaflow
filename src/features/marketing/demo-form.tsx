"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, CircleCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type LeadInput, TEAM_SIZE_LABEL, leadSchema } from "@/lib/lead";
import { LEAD_TEAM_SIZES } from "@/server/db/schema/enums";
import { requestDemo } from "./actions";

const CONTROL =
  "rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none";

export function DemoForm() {
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const form = useForm<LeadInput>({
    resolver: zodResolver(leadSchema),
    defaultValues: {
      name: "",
      email: "",
      agency: "",
      message: "",
      preferredTime: "",
      website: "",
      startedAt: 0,
    },
  });
  const { errors, isSubmitting } = form.formState;

  // Stamped after mount so the time-to-submit check measures a real visit.
  useEffect(() => {
    form.setValue("startedAt", Date.now());
  }, [form]);

  async function onSubmit(values: LeadInput) {
    setError(null);
    const res = await requestDemo(values);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <div
        role="status"
        className="flex flex-col items-start gap-4 rounded-3xl border bg-surface p-8"
      >
        <span
          aria-hidden
          className="grid size-12 place-items-center rounded-full bg-brand-green text-on-brand"
        >
          <CircleCheck className="size-6" />
        </span>
        <h2 className="text-2xl font-extrabold tracking-tight">Thanks — we’ve got your request.</h2>
        <p className="text-ink-muted">
          Someone from RuyaLab will reply to {form.getValues("email")} within one working day to set
          up your walkthrough.
        </p>
        <Link href="/" className="font-semibold underline underline-offset-4">
          Back to the home page
        </Link>
      </div>
    );
  }

  const err = (name: keyof LeadInput) => ({
    "aria-invalid": !!errors[name],
    "aria-describedby": errors[name] ? `${name}-error` : undefined,
  });

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit(onSubmit)}
      aria-labelledby="demo-form-title"
      className="flex flex-col gap-5 rounded-[2rem] border bg-surface p-6 shadow-lift sm:p-10"
    >
      <div>
        <h2 id="demo-form-title" className="text-2xl font-extrabold tracking-tight">
          Request a walkthrough
        </h2>
        <p className="mt-1 text-sm text-ink-muted">All fields except the last two are required.</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="name" label="Your name" error={errors.name?.message}>
          <Input id="name" autoComplete="name" {...err("name")} {...form.register("name")} />
        </Field>
        <Field id="email" label="Work email" error={errors.email?.message}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            {...err("email")}
            {...form.register("email")}
          />
        </Field>
        <Field id="agency" label="Agency or team" error={errors.agency?.message}>
          <Input
            id="agency"
            autoComplete="organization"
            {...err("agency")}
            {...form.register("agency")}
          />
        </Field>
        <Field id="teamSize" label="Team size" error={errors.teamSize?.message}>
          <select
            id="teamSize"
            defaultValue=""
            className={CONTROL}
            {...err("teamSize")}
            {...form.register("teamSize")}
          >
            <option value="" disabled>
              Choose…
            </option>
            {LEAD_TEAM_SIZES.map((s) => (
              <option key={s} value={s}>
                {TEAM_SIZE_LABEL[s]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        id="message"
        label="What would you like to see? (optional)"
        error={errors.message?.message}
      >
        <textarea
          id="message"
          rows={4}
          placeholder="e.g. We deliver 10–20 page sites and lose track of client approvals."
          className={CONTROL}
          {...err("message")}
          {...form.register("message")}
        />
      </Field>
      <Field
        id="preferredTime"
        label="Best time to talk (optional)"
        error={errors.preferredTime?.message}
      >
        <Input
          id="preferredTime"
          placeholder="e.g. Weekday mornings IST"
          {...err("preferredTime")}
          {...form.register("preferredTime")}
        />
      </Field>

      {/* Honeypot: off-screen and skipped by keyboard and screen readers; only bots fill it. */}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="website">Website</label>
        <input id="website" tabIndex={-1} autoComplete="off" {...form.register("website")} />
      </div>

      {error && <FormAlert>{error}</FormAlert>}

      <Button
        type="submit"
        size="lg"
        disabled={isSubmitting}
        className="justify-between pr-1.5 sm:self-start"
      >
        {isSubmitting ? "Sending…" : "Request my demo"}
        <span
          aria-hidden
          className="ml-4 grid size-7 place-items-center rounded-full bg-ink-inverse text-ink"
        >
          <ArrowRight className="size-4" />
        </span>
      </Button>
      <p className="text-xs text-ink-muted">
        We only use these details to arrange your demo. No mailing lists.
      </p>
    </form>
  );
}
