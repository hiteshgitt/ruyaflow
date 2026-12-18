"use client";

import { ImagePlus, MapPin } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { describeSpot, fractionWithin, pinNumbers } from "@/lib/review-pins";
import type { ReviewScreenshot } from "@/server/services/client-reviews";
import { addReviewScreenshot } from "./actions";
import { CommentForm, type ThreadComment, when } from "./review-thread";

const STEP = 0.02;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Screenshots of the shared build with numbered pins. Click (or press Enter, then use the arrow
 * keys) to place a pin, then write the comment for it. Every pin is also listed as text.
 */
export function ScreenshotBoard({
  reviewId,
  screenshots,
  comments,
  canAdd,
  canComment,
  onChanged,
}: {
  reviewId: string | null;
  screenshots: ReviewScreenshot[];
  comments: ThreadComment[];
  canAdd: boolean;
  canComment: boolean;
  onChanged: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const draftRef = useRef<HTMLButtonElement>(null);
  const selected = screenshots.find((s) => s.id === selectedId) ?? screenshots[0] ?? null;
  const numbers = pinNumbers(comments);
  const pins = selected ? comments.filter((c) => c.pin?.screenshotId === selected.id) : [];
  const placing = canComment && !!reviewId && !!selected;

  if (screenshots.length === 0 && !canAdd) return null;

  function select(id: string) {
    setSelectedId(id);
    setDraft(null);
  }

  return (
    <div className="flex flex-col gap-3">
      {screenshots.length > 1 && (
        <div role="group" aria-label="Screenshots" className="flex flex-wrap gap-2">
          {screenshots.map((s, i) => (
            <Button
              key={s.id}
              size="sm"
              variant={s.id === selected?.id ? "default" : "outline"}
              aria-pressed={s.id === selected?.id}
              onClick={() => select(s.id)}
            >
              {s.caption || `Screenshot ${screenshots.length - i}`}
            </Button>
          ))}
        </div>
      )}

      {selected && (
        <figure className="flex flex-col gap-2">
          <div className="relative overflow-hidden rounded-xl border bg-surface-muted">
            {/* eslint-disable-next-line @next/next/no-img-element -- authenticated route, not optimisable */}
            <img
              src={selected.src}
              alt={selected.caption ? `Screenshot: ${selected.caption}` : "Screenshot of the page"}
              className="block h-auto w-full select-none"
              draggable={false}
            />
            {placing && (
              <button
                type="button"
                aria-label="Place a pin on the screenshot"
                className="absolute inset-0 cursor-crosshair focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none focus-visible:ring-inset"
                onClick={(e) => {
                  // Keyboard activation has no pointer position: start in the centre.
                  const spot =
                    e.detail === 0
                      ? { x: 0.5, y: 0.5 }
                      : fractionWithin(
                          e.currentTarget.getBoundingClientRect(),
                          e.clientX,
                          e.clientY,
                        );
                  setDraft(spot);
                  requestAnimationFrame(() => draftRef.current?.focus());
                }}
              />
            )}
            {pins.map((c) => {
              const n = numbers.get(c.id);
              const p = c.pin;
              if (!p || !n) return null;
              return (
                <a
                  key={c.id}
                  href={`#comment-${c.id}`}
                  aria-label={`Pin ${n}, ${describeSpot(p.x, p.y)}: ${c.body.slice(0, 80)}`}
                  className={`absolute z-10 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-xs font-bold shadow-xs focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none ${c.fromClient ? "bg-brand-orange text-ink" : "bg-ink text-white"}`}
                  style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                >
                  {n}
                </a>
              );
            })}
            {draft && (
              <button
                ref={draftRef}
                type="button"
                aria-label={`New pin, ${describeSpot(draft.x, draft.y)}. Arrow keys move it.`}
                className="absolute z-20 flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-dashed border-ink bg-brand-yellow text-ink focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}
                onKeyDown={(e) => {
                  const d = {
                    ArrowLeft: [-1, 0],
                    ArrowRight: [1, 0],
                    ArrowUp: [0, -1],
                    ArrowDown: [0, 1],
                  }[e.key];
                  if (!d) return;
                  e.preventDefault();
                  setDraft({ x: clamp(draft.x + d[0] * STEP), y: clamp(draft.y + d[1] * STEP) });
                }}
              >
                <MapPin aria-hidden className="size-4" />
              </button>
            )}
          </div>
          <figcaption className="text-xs text-ink-muted">
            {selected.caption ? `${selected.caption} · ` : ""}version {selected.buildVersion} ·
            added by {selected.uploadedBy ?? "a former member"} {when(selected.createdAt)}
            {placing && !draft ? " · Click the screenshot to pin a comment to a spot." : ""}
          </figcaption>
        </figure>
      )}

      {draft && selected && reviewId && (
        <div className="rounded-xl border border-dashed bg-surface px-3 py-3">
          <p className="mb-2 text-sm font-semibold">
            Comment for the new pin ({describeSpot(draft.x, draft.y)})
          </p>
          <CommentForm
            reviewId={reviewId}
            withSection={false}
            label="What should change here?"
            pin={{ screenshotId: selected.id, ...draft }}
            onCancel={() => setDraft(null)}
            onDone={() => {
              setDraft(null);
              onChanged();
            }}
          />
        </div>
      )}

      {pins.length > 0 && (
        <ol aria-label="Pins on this screenshot" className="flex flex-col gap-1 text-sm">
          {pins.map((c) => (
            <li key={c.id}>
              <a href={`#comment-${c.id}`} className="underline-offset-4 hover:underline">
                <span className="font-semibold tabular-nums">Pin {numbers.get(c.id)}</span>
                {c.pin ? ` · ${describeSpot(c.pin.x, c.pin.y)}` : ""} — {c.body.slice(0, 120)}
              </a>
            </li>
          ))}
        </ol>
      )}

      {canAdd && reviewId && <UploadForm reviewId={reviewId} onDone={onChanged} onAdded={select} />}
    </div>
  );
}

function UploadForm({
  reviewId,
  onDone,
  onAdded,
}: {
  reviewId: string;
  onDone: () => void;
  onAdded: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fileId = `shot-file-${reviewId}`;
  if (!open)
    return (
      <Button variant="outline" className="w-fit" onClick={() => setOpen(true)}>
        <ImagePlus aria-hidden />
        Add a screenshot
      </Button>
    );
  return (
    <form
      className="flex flex-col gap-2 rounded-xl border bg-surface px-3 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("reviewId", reviewId);
        const f = fd.get("file");
        if (!(f instanceof File) || f.size === 0) return setError("Choose an image");
        setError(null);
        start(async () => {
          const res = await addReviewScreenshot(fd);
          if (!res.ok) return setError(res.error);
          setOpen(false);
          onAdded(res.data.id);
          onDone();
        });
      }}
    >
      <Field id={fileId} label="Screenshot of the page (PNG, JPG, WebP or GIF, up to 10 MB)">
        <input
          id={fileId}
          name="file"
          type="file"
          accept=".png,.jpg,.jpeg,.webp,.gif"
          className="text-sm"
        />
      </Field>
      <Field id={`${fileId}-caption`} label="What does it show? (optional)">
        <Input
          id={`${fileId}-caption`}
          name="caption"
          maxLength={200}
          placeholder="e.g. Desktop, top of the page"
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Uploading…" : "Upload"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {error && <FormAlert>{error}</FormAlert>}
    </form>
  );
}
