"use client";

import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { describeSpot, pinNumbers } from "@/lib/review-pins";
import type { ClientReviewDetail } from "@/server/services/client-reviews";
import { addReviewComment } from "./actions";

export type ThreadComment = ClientReviewDetail["comments"][number];

export const textareaClass =
  "rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none";

export const when = (d: Date) =>
  new Date(d).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/** The client-visible thread for a page. `renderActions` adds per-comment controls (team side). */
export function ReviewThread({
  comments,
  viewerIsClient,
  renderActions,
}: {
  comments: ThreadComment[];
  viewerIsClient: boolean;
  renderActions?: (c: ThreadComment) => React.ReactNode;
}) {
  if (comments.length === 0) return <p className="text-sm text-ink-muted">No feedback yet.</p>;
  const numbers = pinNumbers(comments);
  return (
    <ol className="flex flex-col gap-3">
      {comments.map((c) => {
        const mine = viewerIsClient === c.fromClient;
        const n = numbers.get(c.id);
        return (
          <li
            key={c.id}
            id={`comment-${c.id}`}
            className={`scroll-mt-24 rounded-xl border px-3 py-2.5 text-sm target:ring-2 target:ring-brand-blue ${mine ? "bg-surface" : "bg-surface-muted"}`}
          >
            <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-ink-muted">
              <span className="font-semibold text-ink">{c.author}</span>
              <span>{c.fromClient ? "Client" : "Delivery team"}</span>
              <time dateTime={new Date(c.createdAt).toISOString()}>{when(c.createdAt)}</time>
            </div>
            {c.pin && n && (
              <p className="mt-1 text-xs font-semibold">
                Pin {n} on a screenshot{" "}
                <span className="font-medium">({describeSpot(c.pin.x, c.pin.y)})</span>
              </p>
            )}
            {c.section && (
              <p className="mt-1 text-xs font-semibold">
                Where: <span className="font-medium">{c.section}</span>
              </p>
            )}
            <p className="mt-1 whitespace-pre-wrap">{c.body}</p>
            {renderActions?.(c)}
          </li>
        );
      })}
    </ol>
  );
}

export function CommentForm({
  reviewId,
  withSection,
  onDone,
  onCancel,
  pin,
  label = "Add a comment",
}: {
  reviewId: string;
  withSection: boolean;
  onDone: () => void;
  onCancel?: () => void;
  pin?: { screenshotId: string; x: number; y: number };
  label?: string;
}) {
  const [body, setBody] = useState("");
  const [section, setSection] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fieldId = `rc-${reviewId}`;
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!body.trim()) return setError("Write a comment");
        setError(null);
        start(async () => {
          const res = await addReviewComment({
            reviewId,
            body,
            section: withSection ? section : undefined,
            pin,
          });
          if (!res.ok) return setError(res.error);
          setBody("");
          setSection("");
          onDone();
        });
      }}
    >
      <Field id={fieldId} label={label}>
        <textarea
          id={fieldId}
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className={textareaClass}
        />
      </Field>
      {withSection && (
        <Field id={`${fieldId}-where`} label="Where on the page? (optional)">
          <Input
            id={`${fieldId}-where`}
            value={section}
            placeholder="e.g. hero, pricing table, footer"
            onChange={(e) => setSection(e.target.value)}
          />
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" className="w-fit" disabled={pending}>
          {pending ? "Sending…" : "Send"}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {error && <FormAlert>{error}</FormAlert>}
    </form>
  );
}
