"use client";

import { CircleCheck, ExternalLink, MessageSquareWarning } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { REVIEW_CHIP } from "@/lib/client-review";
import type { ClientReviewDetail } from "@/server/services/client-reviews";
import { decideClientReview } from "./actions";
import { CommentForm, ReviewThread, textareaClass, when } from "./review-thread";
import { ScreenshotBoard } from "./screenshot-board";

/** What the client sees for one shared page build. */
export function ClientReviewView({ review }: { review: ClientReviewDetail }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "approve" | "changes">("idle");
  const [feedback, setFeedback] = useState("");
  const [section, setSection] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const refresh = () => router.refresh();

  function decide(decision: "approved" | "changes_requested") {
    if (decision === "changes_requested" && !feedback.trim())
      return setError("Tell the team what should change");
    setError(null);
    start(async () => {
      const res = await decideClientReview({
        reviewId: review.id,
        decision,
        feedback: feedback || undefined,
        section: section || undefined,
      });
      if (!res.ok) return setError(res.error);
      setMode("idle");
      refresh();
    });
  }

  return (
    <div className="mt-6 flex flex-col gap-6">
      <section className="rounded-2xl border bg-surface p-5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip {...REVIEW_CHIP[review.status]} />
          <span className="text-sm text-ink-muted">
            Version {review.buildVersion} · shared {when(review.sharedAt)}
          </span>
        </div>
        {review.message && (
          <p className="mt-3 rounded-lg bg-surface-muted px-3 py-2 text-sm whitespace-pre-wrap">
            “{review.message}”
          </p>
        )}
        <Button asChild className="mt-4">
          <a href={review.url} target="_blank" rel="noopener noreferrer">
            Open the page to review
            <ExternalLink aria-hidden />
          </a>
        </Button>
        <p className="mt-2 text-xs text-ink-muted">
          Opens the staging site in a new tab. Your decision applies to this version only.
        </p>
      </section>

      {review.can.decide && (
        <section aria-labelledby="decide-heading" className="rounded-2xl border bg-surface p-5">
          <h2 id="decide-heading" className="text-base font-bold">
            Your decision
          </h2>
          {mode === "idle" && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => setMode("approve")}>
                <CircleCheck aria-hidden />
                Approve this version
              </Button>
              <Button variant="outline" onClick={() => setMode("changes")}>
                <MessageSquareWarning aria-hidden />
                Request changes
              </Button>
            </div>
          )}
          {mode !== "idle" && (
            <form
              className="mt-3 flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                decide(mode === "approve" ? "approved" : "changes_requested");
              }}
            >
              <Field
                id="cr-feedback"
                label={mode === "approve" ? "Anything to add? (optional)" : "What should change?"}
              >
                <textarea
                  id="cr-feedback"
                  rows={4}
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  className={textareaClass}
                />
              </Field>
              {mode === "changes" && (
                <Field id="cr-where" label="Where on the page? (optional)">
                  <Input
                    id="cr-where"
                    value={section}
                    placeholder="e.g. hero, pricing table, footer"
                    onChange={(e) => setSection(e.target.value)}
                  />
                </Field>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={pending}>
                  {mode === "approve" ? "Confirm approval" : "Send change request"}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setMode("idle")}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {error && (
            <div className="mt-3">
              <FormAlert>{error}</FormAlert>
            </div>
          )}
        </section>
      )}

      {(review.screenshots.length > 0 || review.can.addScreenshot) && (
        <section aria-labelledby="shots-heading" className="rounded-2xl border bg-surface p-5">
          <h2 id="shots-heading" className="text-base font-bold">
            Point at it
          </h2>
          <p className="mt-1 mb-3 text-sm text-ink-muted">
            Add a screenshot of the page and click on it to pin a comment to the exact spot.
          </p>
          <ScreenshotBoard
            reviewId={review.id}
            screenshots={review.screenshots}
            comments={review.comments}
            canAdd={review.can.addScreenshot}
            canComment={review.can.comment && review.status === "open"}
            onChanged={refresh}
          />
        </section>
      )}

      <section aria-labelledby="thread-heading" className="rounded-2xl border bg-surface p-5">
        <h2 id="thread-heading" className="text-base font-bold">
          Feedback
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Everything here is shared between you and the delivery team.
        </p>
        <div className="mt-4">
          <ReviewThread comments={review.comments} viewerIsClient />
        </div>
        {review.can.comment && (
          <div className="mt-4">
            <CommentForm reviewId={review.id} withSection onDone={refresh} />
          </div>
        )}
      </section>
    </div>
  );
}
