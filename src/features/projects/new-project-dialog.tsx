"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PROJECT_CATEGORY_LABEL, PROJECT_CATEGORY_OPTIONS } from "@/lib/display";
import { PROJECT_CATEGORIES } from "@/server/db/schema/enums";
import { createProject } from "./actions";

const schema = z
  .object({
    name: z.string().trim().min(1, "Name the project").max(200),
    category: z.enum(PROJECT_CATEGORIES),
    clientName: z.string().trim().max(200),
    startDate: z.iso.date().or(z.literal("")),
    targetLaunchDate: z.iso.date().or(z.literal("")),
  })
  .refine((v) => !v.startDate || !v.targetLaunchDate || v.targetLaunchDate >= v.startDate, {
    path: ["targetLaunchDate"],
    message: "Launch date is before the start date",
  });
type Values = z.infer<typeof schema>;

export function NewProjectDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: "",
      category: "website",
      clientName: "",
      startDate: "",
      targetLaunchDate: "",
    },
  });

  async function onSubmit(v: Values) {
    setError(null);
    const res = await createProject(v);
    if (!res.ok) return setError(res.error);
    setOpen(false);
    form.reset();
    router.push(`/projects/${res.data.id}`);
  }

  const errors = form.formState.errors;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        New project
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            Pick website, landing page, or daily changes — then add the matching rows (pages, LPs,
            or changes).
          </DialogDescription>
        </DialogHeader>
        <form
          id="new-project"
          onSubmit={form.handleSubmit(onSubmit)}
          noValidate
          className="flex flex-col gap-4"
        >
          <Field id="np-name" label="Project name" error={errors.name?.message}>
            <Input
              id="np-name"
              aria-invalid={!!errors.name}
              aria-describedby={errors.name ? "np-name-error" : undefined}
              {...form.register("name")}
            />
          </Field>
          <Field id="np-category" label="Category" error={errors.category?.message}>
            <Controller
              control={form.control}
              name="category"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger
                    id="np-category"
                    aria-invalid={!!errors.category}
                    aria-describedby={errors.category ? "np-category-error" : undefined}
                  >
                    <SelectValue placeholder="Choose category" />
                  </SelectTrigger>
                  <SelectContent>
                    {PROJECT_CATEGORY_OPTIONS.map((c) => (
                      <SelectItem key={c} value={c}>
                        {PROJECT_CATEGORY_LABEL[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </Field>
          <Field id="np-client" label="Client (optional)" error={errors.clientName?.message}>
            <Input id="np-client" {...form.register("clientName")} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="np-start" label="Start date" error={errors.startDate?.message}>
              <Input id="np-start" type="date" {...form.register("startDate")} />
            </Field>
            <Field id="np-launch" label="Target launch" error={errors.targetLaunchDate?.message}>
              <Input
                id="np-launch"
                type="date"
                aria-invalid={!!errors.targetLaunchDate}
                aria-describedby={errors.targetLaunchDate ? "np-launch-error" : undefined}
                {...form.register("targetLaunchDate")}
              />
            </Field>
          </div>
          {error && <FormAlert>{error}</FormAlert>}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="new-project" disabled={form.formState.isSubmitting}>
            Create project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
