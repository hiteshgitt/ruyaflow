"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";

const schema = z.object({ name: z.string().trim().min(2, "Use at least 2 characters").max(80) });
type Values = z.infer<typeof schema>;

function slugify(name: string) {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  // Suffix keeps slugs unique without a round trip; the name is what people see.
  return `${base || "workspace"}-${crypto.randomUUID().slice(0, 6)}`;
}

export function CreateOrgForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "" } });
  const { errors, isSubmitting } = form.formState;

  async function onSubmit({ name }: Values) {
    setError(null);
    const created = await authClient.organization.create({ name, slug: slugify(name) });
    if (created.error || !created.data) {
      setError(created.error?.message ?? "Could not create the workspace. Try again.");
      return;
    }
    const active = await authClient.organization.setActive({ organizationId: created.data.id });
    if (active.error) {
      setError(active.error.message ?? "Workspace created, but could not switch to it.");
      return;
    }
    router.replace("/projects");
    router.refresh();
  }

  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight">Set up your workspace</h1>
      <p className="mt-2 text-ink-muted">
        One workspace per agency. You&rsquo;ll be its admin and can invite your team and clients
        next.
      </p>
      <form noValidate onSubmit={form.handleSubmit(onSubmit)} className="mt-8 flex flex-col gap-5">
        <Field id="org-name" label="Agency name" error={errors.name?.message}>
          <Input
            id="org-name"
            autoComplete="organization"
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? "org-name-error" : undefined}
            {...form.register("name")}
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
          Create workspace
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
