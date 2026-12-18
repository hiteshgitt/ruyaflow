"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CR_TYPE_LABEL } from "@/lib/change-requests";
import { TEAM_REVIEW_CHIP } from "@/lib/client-review";
import { CHANGE_REQUEST_TYPES, type ChangeRequestType } from "@/server/db/schema/enums";
import type { PageClientReview } from "@/server/services/client-reviews";
import {
  loadPageClientReview,
  logFeedbackAsChangeRequest,
  shareForClientReview,
  withdrawClientReview,
} from "./actions";
import {
  CommentForm,
  ReviewThread,
  type ThreadComment,
  textareaClass,
  when,
} from "./review-thread";
import { ScreenshotBoard } from "./screenshot-board";

/**
 * Team side of the client review: share the current build, see the client's decision and
 * feedback, reply, and log feedback as a change request. `buildUrl` reloads it on a new build.
 */
export function PageClientReviewSection({
  pageId,
  projectId,
  buildUrl,
  onChanged,
}: {
  pageId: string;
  projectId: string;
  buildUrl: string | null;
  onChanged: () => Promise<void>;
}) {
  const [data, setData] = useState<PageClientReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [sharing, setSharing] = useState(false);
  const [pending, start] = useTransition();

  const load = useCallback(async () => {
    const res = await loadPageClientReview(pageId);
    if (res.ok) setData(res.data);
    else setError(res.error);
  }, [pageId]);

  useEffect(() => {
    let stale = false;
    loadPageClientReview(pageId).then((res) => {
      if (stale) return;
      if (res.ok) setData(res.data);
      else setError(res.error);
    });
    return () => {
      stale = true;
    };
  }, [pageId, buildUrl]);

  const after = async () => {
    await load();
    await onChanged();
  };

  if (!data) return <p className="text-sm text-ink-muted">{error ?? "Loading client review…"}</p>;

  const { latest, can } = data;
  const sharedCurrent =
    latest && latest.status !== "superseded" && latest.buildVersion === data.buildVersion;

  return (
    <div className="flex flex-col gap-3">
      {latest ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusChip {...TEAM_REVIEW_CHIP[latest.status]} />
          <span className="text-ink-muted">
            Build v{latest.buildVersion} shared {when(latest.sharedAt)}
            {latest.decidedAt ? ` · decided ${when(latest.decidedAt)}` : ""}
          </span>
        </div>
      ) : (
        <p className="text-sm text-ink-muted">Not shared with the client yet.</p>
      )}

      {can.share && !data.hasBuild && (
        <p className="text-sm text-ink-muted">Add the staging link before sharing.</p>
      )}
      {can.share && data.hasBuild && !data.hasClientReviewers && (
        <p className="text-sm text-ink-muted">
          No client reviewer on this project yet —{" "}
          <Link
            href={`/projects/${projectId}/members`}
            className="font-semibold text-ink underline underline-offset-4"
          >
            add them in Plan &amp; team
          </Link>{" "}
          with the Client reviewer role.
        </p>
      )}
      {can.share && data.hasBuild && data.hasClientReviewers && !sharedCurrent && (
        <>
          {!sharing ? (
            <Button variant="outline" className="w-fit" onClick={() => setSharing(true)}>
              Share build v{data.buildVersion} with the client
            </Button>
          ) : (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setError(null);
                start(async () => {
                  const res = await shareForClientReview({ pageId, message });
                  if (!res.ok) return setError(res.error);
                  setSharing(false);
                  setMessage("");
                  await after();
                });
              }}
            >
              <Field id={`share-${pageId}`} label="Note to the client (optional)">
                <textarea
                  id={`share-${pageId}`}
                  rows={2}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="What to look at, what changed since last time"
                  className={textareaClass}
                />
              </Field>
              <div className="flex gap-2">
                <Button type="submit" disabled={pending}>
                  Share with client
                </Button>
                <Button type="button" variant="ghost" onClick={() => setSharing(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </>
      )}
      {can.share && latest?.status === "open" && (
        <Button
          variant="ghost"
          size="sm"
          className="w-fit"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await withdrawClientReview(latest.id);
              if (!res.ok) return setError(res.error);
              await after();
            })
          }
        >
          Withdraw from the client
        </Button>
      )}

      {(data.comments.length > 0 || latest) && (
        <div className="mt-2">
          <h4 className="mb-2 text-sm font-semibold">Client thread</h4>
          <ReviewThread
            comments={data.comments}
            viewerIsClient={false}
            renderActions={(c) => (
              <FeedbackActions
                comment={c}
                projectId={projectId}
                canLog={can.logChange}
                onLogged={after}
              />
            )}
          />
        </div>
      )}
      {(data.screenshots.length > 0 || can.addScreenshot) && (
        <div className="mt-2">
          <h4 className="mb-2 text-sm font-semibold">Screenshots &amp; pins</h4>
          <ScreenshotBoard
            reviewId={latest?.id ?? null}
            screenshots={data.screenshots}
            comments={data.comments}
            canAdd={can.addScreenshot}
            canComment={can.reply && latest?.status === "open"}
            onChanged={() => void after()}
          />
        </div>
      )}
      {latest && can.reply && (
        <CommentForm
          reviewId={latest.id}
          withSection={false}
          label="Reply to the client (they will see this)"
          onDone={() => void after()}
        />
      )}
      {error && <FormAlert>{error}</FormAlert>}
    </div>
  );
}

function FeedbackActions({
  comment,
  projectId,
  canLog,
  onLogged,
}: {
  comment: ThreadComment;
  projectId: string;
  canLog: boolean;
  onLogged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<ChangeRequestType>("development");
  const [title, setTitle] = useState(comment.body.split("\n")[0]?.slice(0, 120) ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (comment.changeRequest)
    return (
      <Link
        href={`/projects/${projectId}/changes`}
        className="mt-2 inline-block text-xs font-semibold underline underline-offset-4"
      >
        Logged as {comment.changeRequest.key}
      </Link>
    );
  if (!comment.fromClient || !canLog) return null;
  if (!open)
    return (
      <Button variant="ghost" size="xs" className="mt-1" onClick={() => setOpen(true)}>
        Log as change request
      </Button>
    );
  return (
    <form
      className="mt-2 flex flex-col gap-2 border-t pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await logFeedbackAsChangeRequest({ commentId: comment.id, type, title });
          if (!res.ok) return setError(res.error);
          setOpen(false);
          await onLogged();
        });
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <Field id={`lt-${comment.id}`} label="Title">
          <Input id={`lt-${comment.id}`} value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field id={`ly-${comment.id}`} label="Type">
          <Select value={type} onValueChange={(v) => setType(v as ChangeRequestType)}>
            <SelectTrigger id={`ly-${comment.id}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHANGE_REQUEST_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {CR_TYPE_LABEL[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          Log change request
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {error && <FormAlert>{error}</FormAlert>}
    </form>
  );
}
