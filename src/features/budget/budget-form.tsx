"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { BudgetKind } from "@/lib/budget";
import { setProjectBudget } from "./actions";

/** PM form: set, change or remove the project's budget. */
export function BudgetForm({
  projectId,
  current,
}: {
  projectId: string;
  current: { kind: BudgetKind; minutes: number; alertPercent: number; note: string | null } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(!current);
  const [kind, setKind] = useState<BudgetKind>(current?.kind ?? "retainer");
  const [hours, setHours] = useState(current ? String(current.minutes / 60) : "");
  const [alert, setAlert] = useState(String(current?.alertPercent ?? 80));
  const [note, setNote] = useState(current?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, start] = useTransition();

  function save(budget: Parameters<typeof setProjectBudget>[0]["budget"]) {
    setError(null);
    start(async () => {
      const res = await setProjectBudget({ projectId, budget });
      if (!res.ok) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  }

  if (!open)
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        Change budget
      </Button>
    );

  return (
    <form
      className="flex flex-col gap-4 rounded-2xl border bg-surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const h = Number(hours);
        const a = Number(alert);
        if (!Number.isFinite(h) || h <= 0)
          return setError("Enter the budget in hours, more than 0");
        if (!Number.isInteger(a) || a < 1 || a > 100)
          return setError("The alert level is a whole percentage from 1 to 100");
        save({ kind, hours: h, alertPercent: a, note: note || undefined });
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold">Budget type</legend>
        {(
          [
            ["retainer", "Monthly retainer", "Hours per calendar month; resets on the 1st."],
            ["fixed", "Fixed project", "One total for the whole project."],
          ] as const
        ).map(([value, label, hint]) => (
          <label key={value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="budget-kind"
              value={value}
              checked={kind === value}
              onChange={() => setKind(value)}
              className="mt-1 size-4 accent-ink"
            />
            <span>
              <span className="font-semibold">{label}</span>
              <span className="block text-xs text-ink-muted">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="budget-hours" label={kind === "retainer" ? "Hours per month" : "Total hours"}>
          <Input
            id="budget-hours"
            inputMode="decimal"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            placeholder="e.g. 40"
          />
        </Field>
        <Field id="budget-alert" label="Warn me at (% used)">
          <Input
            id="budget-alert"
            inputMode="numeric"
            value={alert}
            onChange={(e) => setAlert(e.target.value)}
          />
        </Field>
      </div>
      <Field id="budget-note" label="Note (optional, e.g. contract reference)">
        <Input
          id="budget-note"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          Save budget
        </Button>
        {current && (
          <>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            {confirmRemove ? (
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm">Remove the budget? Recorded time stays.</span>
                <Button
                  type="button"
                  variant="outline"
                  className="border-brand-orange"
                  disabled={pending}
                  onClick={() => save(null)}
                >
                  Yes, remove
                </Button>
                <Button type="button" variant="ghost" onClick={() => setConfirmRemove(false)}>
                  Keep it
                </Button>
              </span>
            ) : (
              <Button
                type="button"
                variant="outline"
                className="border-brand-orange"
                onClick={() => setConfirmRemove(true)}
              >
                Remove budget
              </Button>
            )}
          </>
        )}
      </div>
      {error && <FormAlert>{error}</FormAlert>}
    </form>
  );
}
