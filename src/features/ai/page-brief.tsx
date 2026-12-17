"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { FormAlert } from "@/components/form-alert";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import type { EvidenceItem } from "@/lib/ai-brief";
import { relativeTime } from "@/lib/display";
import type { PageBrief, StoredBrief } from "@/server/services/ai-briefs";
import { decidePageBrief, generatePageBrief, loadPageBrief } from "./actions";

/**
 * AI readiness brief, clearly labelled as a suggestion. Every point shows the evidence it rests
 * on; nothing here changes gates, approvals or scope.
 */
export function PageBriefSection({ pageId }: { pageId: string }) {
  const [data, setData] = useState<PageBrief | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let stale = false;
    loadPageBrief(pageId).then((res) => {
      if (stale) return;
      if (res.ok) setData(res.data);
      else setError(res.error);
    });
    return () => {
      stale = true;
    };
  }, [pageId]);

  if (!data) return <p className="text-sm text-ink-muted">{error ?? "Loading…"}</p>;

  const latest = data.latest;
  const write = () => {
    setError(null);
    start(async () => {
      const res = await generatePageBrief(pageId);
      if (!res.ok) return setError(res.error);
      setData({ ...data, latest: res.data });
    });
  };

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="inline-flex w-fit items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold">
        <Sparkles aria-hidden className="size-3.5" />
        AI suggestion · people decide
      </p>

      {!data.available && (
        <p className="text-ink-muted">
          AI briefs aren&apos;t set up on this server. An admin can turn them on by adding an
          Anthropic API key; until then no page data is sent anywhere.
        </p>
      )}

      {latest && <BriefView brief={latest} onDecided={(b) => setData({ ...data, latest: b })} />}

      {data.available && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" onClick={write} disabled={pending}>
            <Sparkles aria-hidden />
            {pending
              ? "Reading the evidence…"
              : latest
                ? "Write a new brief"
                : "Write a readiness brief"}
          </Button>
          {pending && (
            <span className="text-xs text-ink-muted" role="status">
              This can take up to a minute.
            </span>
          )}
          {!pending && !latest && (
            <span className="text-xs text-ink-muted">
              Sends this page&apos;s bugs, checks, sign-offs and client feedback to Claude.
            </span>
          )}
        </div>
      )}
      {error && <FormAlert>{error}</FormAlert>}
    </div>
  );
}

function BriefView({
  brief: b,
  onDecided,
}: {
  brief: StoredBrief;
  onDecided: (b: StoredBrief) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const byId = new Map(b.evidence.map((e) => [e.id, e]));
  const decide = (disposition: "accepted" | "rejected") =>
    start(async () => {
      setError(null);
      const res = await decidePageBrief({ briefId: b.id, disposition });
      if (!res.ok) return setError(res.error);
      onDecided({ ...b, disposition, decidedAt: new Date(), decidedBy: "you" });
    });

  return (
    <div className="flex flex-col gap-3 rounded-2xl border px-4 py-3">
      <p className="font-semibold">{b.brief.headline}</p>

      {b.brief.risks.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs font-semibold text-ink-muted">Risks</h4>
          <ul className="flex flex-col gap-2">
            {b.brief.risks.map((r, i) => (
              <li key={i}>
                {r.text} <Cites ids={r.evidence} byId={byId} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {b.brief.nextActions.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs font-semibold text-ink-muted">Suggested next actions</h4>
          <ul className="flex flex-col gap-2">
            {b.brief.nextActions.map((a, i) => (
              <li key={i}>
                <span className="mr-1.5 rounded-full bg-surface-muted px-2 py-0.5 text-xs font-semibold">
                  {a.owner === "Unknown" ? "Owner unclear" : a.owner}
                </span>
                {a.text} <Cites ids={a.evidence} byId={byId} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {b.brief.unknowns.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs font-semibold text-ink-muted">Not known from the evidence</h4>
          <ul className="list-disc pl-5 text-ink-muted">
            {b.brief.unknowns.map((u, i) => (
              <li key={i}>{u}</li>
            ))}
          </ul>
        </div>
      )}
      {b.brief.droppedUncited > 0 && (
        <p className="text-xs text-ink-muted">
          {b.brief.droppedUncited} {b.brief.droppedUncited === 1 ? "point was" : "points were"}{" "}
          removed because {b.brief.droppedUncited === 1 ? "it" : "they"} cited no recorded evidence.
        </p>
      )}

      {b.evidence.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs font-semibold text-ink-muted hover:text-ink">
            Evidence cited ({b.evidence.length}), as it read when written
          </summary>
          <dl className="mt-2 flex flex-col gap-1.5 text-xs">
            {b.evidence.map((e) => (
              <div key={e.id}>
                <dt className="inline font-semibold tabular-nums">{e.id}</dt>{" "}
                <dd className="inline text-ink-muted">{e.text}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t pt-2 text-xs text-ink-muted">
        <span>
          Written by {b.model} {relativeTime(b.createdAt)}
        </span>
        <span aria-hidden>·</span>
        {b.disposition === "pending" ? (
          <>
            <span>Was this useful?</span>
            <Button size="xs" variant="ghost" disabled={pending} onClick={() => decide("accepted")}>
              Useful
            </Button>
            <Button size="xs" variant="ghost" disabled={pending} onClick={() => decide("rejected")}>
              Not useful
            </Button>
          </>
        ) : (
          <StatusChip
            tone={b.disposition === "accepted" ? "positive" : "neutral"}
            label={`Marked ${b.disposition === "accepted" ? "useful" : "not useful"}${b.decidedBy ? ` by ${b.decidedBy}` : ""}`}
          />
        )}
      </div>
      {error && <FormAlert>{error}</FormAlert>}
    </div>
  );
}

function Cites({ ids, byId }: { ids: string[]; byId: Map<string, EvidenceItem> }) {
  return (
    <span className="inline-flex flex-wrap gap-1 align-middle">
      {ids.map((id) => (
        <span
          key={id}
          title={byId.get(id)?.text}
          className="rounded-full border px-1.5 py-px text-[11px] font-semibold text-ink-muted tabular-nums"
        >
          <span className="sr-only">Evidence </span>
          {id}
        </span>
      ))}
    </span>
  );
}
