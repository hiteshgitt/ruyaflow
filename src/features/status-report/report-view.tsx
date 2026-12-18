import { StatusChip } from "@/components/status-chip";
import { STAGE_LABEL } from "@/lib/display";
import type { StatusReport } from "@/lib/status-report";
import type { Stage } from "@/server/db/schema/enums";

const STAGE_ORDER: Stage[] = ["design", "development", "qa", "internal_review", "done"];

/** "Mon 14 Dec 2026" for a YYYY-MM-DD calendar day, never shifted by the viewer's zone. */
export function formatDay(day: string) {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The weekly report, client-safe. Used for the team's preview and the client's copy. */
export function ReportView({ r, note }: { r: StatusReport; note: string | null }) {
  const pct = r.progress.total === 0 ? 0 : Math.round((r.progress.done / r.progress.total) * 100);
  return (
    <div className="flex flex-col gap-6 text-sm">
      <p className="text-ink-muted">
        Week of {formatDay(r.period.start)} – {formatDay(r.period.end)}
      </p>
      {note && (
        <section className="rounded-2xl border bg-surface px-4 py-3">
          <h2 className="mb-1 text-xs font-bold tracking-wide text-ink-muted uppercase">
            Note from the team
          </h2>
          <p className="whitespace-pre-wrap">{note}</p>
        </section>
      )}

      <Section title="Progress">
        <p>
          <span className="text-lg font-extrabold tabular-nums">
            {r.progress.done} of {r.progress.total}
          </span>{" "}
          pages done{" "}
          <span className="text-ink-muted">
            ({pct}%) · {r.progress.movedForward} moved forward this week
          </span>
        </p>
        <div
          className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-surface-muted"
          role="img"
          aria-label={`${r.progress.done} of ${r.progress.total} pages done`}
        >
          <div className="bg-status-positive" style={{ width: `${pct}%` }} />
        </div>
        <table className="mt-3 w-full max-w-md text-left">
          <caption className="sr-only">Pages by stage</caption>
          <tbody className="divide-y">
            {STAGE_ORDER.map((s) => (
              <tr key={s}>
                <th scope="row" className="py-1 font-medium">
                  {STAGE_LABEL[s]}
                </th>
                <td className="py-1 text-right tabular-nums">{r.progress.byStage[s]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {r.progress.finishedThisWeek.length > 0 && (
          <p className="mt-3">
            <span className="font-semibold">Finished this week:</span>{" "}
            {r.progress.finishedThisWeek.map((p) => `${p.name} (${p.key})`).join(", ")}
          </p>
        )}
      </Section>

      <Section title="Waiting on you">
        {r.waitingOnClient.length === 0 ? (
          <p className="text-ink-muted">Nothing is waiting for your review.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {r.waitingOnClient.map((w) => (
              <li key={w.key} className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{w.name}</span>
                <span className="text-ink-muted">
                  shared {formatDay(w.sharedOn)}
                  {w.days > 0 ? ` · waiting ${w.days} ${w.days === 1 ? "day" : "days"}` : ""}
                </span>
                {w.days >= 3 && <StatusChip tone="attention" label="Needs your review" />}
              </li>
            ))}
          </ul>
        )}
        {r.clientDecisions.length > 0 && (
          <p className="mt-2">
            <span className="font-semibold">Your decisions this week:</span>{" "}
            {r.clientDecisions
              .map(
                (d) => `${d.name} ${d.decision === "approved" ? "approved" : "changes requested"}`,
              )
              .join(", ")}
          </p>
        )}
      </Section>

      <Section title="Quality">
        <ul className="flex flex-col gap-1">
          <li>
            {r.quality.reported} issues found and {r.quality.resolved} resolved this week.
          </li>
          <li>
            Open now: {r.quality.openSevere} serious, {r.quality.openOther} minor.
          </li>
          <li>
            Automated checks on staging:{" "}
            {r.quality.checks
              ? `${r.quality.checks.passed} of ${r.quality.checks.total} passing`
              : "not run yet"}
            .
          </li>
        </ul>
      </Section>

      <Section title="Changes">
        {r.changes.logged.length === 0 && r.changes.agreedThisWeek === 0 ? (
          <p className="text-ink-muted">No change requests this week.</p>
        ) : (
          <>
            {r.changes.logged.length > 0 && (
              <ul className="flex flex-col gap-1">
                {r.changes.logged.map((c) => (
                  <li key={c.key}>
                    <span className="font-semibold tabular-nums">{c.key}</span> {c.title}{" "}
                    <span className="text-ink-muted">
                      ·{" "}
                      {c.status === "open"
                        ? "being estimated"
                        : c.status === "authorized"
                          ? "agreed"
                          : c.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2">
              {r.changes.agreedThisWeek} agreed this week
              {r.changes.agreedBillableHours !== null
                ? ` · ${r.changes.agreedBillableHours} billable hours estimated`
                : ""}
              .
            </p>
          </>
        )}
      </Section>

      <Section title="Coming up">
        {r.ahead.dueNextWeek.length === 0 ? (
          <p className="text-ink-muted">No pages due next week.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {r.ahead.dueNextWeek.map((p) => (
              <li key={p.key}>
                <span className="font-semibold">{p.name}</span>{" "}
                <span className="text-ink-muted">
                  due {formatDay(p.due)} · now in {STAGE_LABEL[p.stage]}
                </span>
              </li>
            ))}
          </ul>
        )}
        {r.ahead.overdue.length > 0 && (
          <div className="mt-3">
            <StatusChip tone="negative" label={`${r.ahead.overdue.length} behind schedule`} />
            <ul className="mt-1 flex flex-col gap-1">
              {r.ahead.overdue.map((p) => (
                <li key={p.key}>
                  <span className="font-semibold">{p.name}</span>{" "}
                  <span className="text-ink-muted">
                    was due {formatDay(p.due)} · in {STAGE_LABEL[p.stage]}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {r.ahead.blocked > 0 && (
          <p className="mt-2">
            {r.ahead.blocked} {r.ahead.blocked === 1 ? "page is" : "pages are"} on hold until a
            blocker is cleared.
          </p>
        )}
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="break-inside-avoid">
      <h2 className="mb-2 text-base font-bold">{title}</h2>
      {children}
    </section>
  );
}
