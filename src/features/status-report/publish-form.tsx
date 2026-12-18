"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { publishStatusReport } from "./actions";

/** The PM's note and the publish button under the preview. */
export function PublishForm({
  projectId,
  weekStart,
  clientCount,
}: {
  projectId: string;
  weekStart: string;
  clientCount: number;
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-col gap-3 rounded-2xl border bg-surface px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await publishStatusReport({ projectId, weekStart, note });
          if (!res.ok) return setError(res.error);
          setDone(
            res.data.recipients === 0
              ? "Published. No client reviewer is on this project yet, so nobody was notified."
              : `Published and sent to ${res.data.recipients} client ${res.data.recipients === 1 ? "reviewer" : "reviewers"}.`,
          );
          setNote("");
          router.refresh();
        });
      }}
    >
      <Field id="report-note" label="Note to the client (optional, shown at the top)">
        <textarea
          id="report-note"
          rows={3}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Highlights, decisions you need from them, anything the numbers don't say"
          className="rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          Publish to client
        </Button>
        <span className="text-xs text-ink-muted">
          {clientCount === 0
            ? "No client reviewer on this project yet — add one in Plan & team to send it."
            : `Freezes this report and notifies ${clientCount} client ${clientCount === 1 ? "reviewer" : "reviewers"} by email.`}
        </span>
      </div>
      {done && (
        <p role="status" className="text-sm font-semibold">
          {done}
        </p>
      )}
      {error && <FormAlert>{error}</FormAlert>}
    </form>
  );
}
