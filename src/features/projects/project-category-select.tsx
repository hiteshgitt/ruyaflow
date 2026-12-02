"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormAlert } from "@/components/form-alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PROJECT_CATEGORY_LABEL, PROJECT_CATEGORY_OPTIONS } from "@/lib/display";
import type { ProjectCategory } from "@/server/db/schema/enums";
import { setProjectCategory } from "./actions";

/** Compact control so PMs can retag a project for the home tabs without leaving the register. */
export function ProjectCategorySelect({
  projectId,
  category,
}: {
  projectId: string;
  category: ProjectCategory;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-1">
      <Select
        value={category}
        disabled={pending}
        onValueChange={(v) => {
          const next = v as ProjectCategory;
          if (next === category) return;
          setError(null);
          start(async () => {
            const res = await setProjectCategory({ projectId, category: next });
            if (!res.ok) return setError(res.error);
            router.refresh();
          });
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label="Project category"
          className="h-8 w-auto min-w-[10rem] rounded-full"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PROJECT_CATEGORY_OPTIONS.map((c) => (
            <SelectItem key={c} value={c}>
              {PROJECT_CATEGORY_LABEL[c]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error && <FormAlert>{error}</FormAlert>}
    </div>
  );
}
