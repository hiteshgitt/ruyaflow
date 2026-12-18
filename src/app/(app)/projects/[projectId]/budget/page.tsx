import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LiveRefresh } from "@/components/live-refresh";
import { StatusChip } from "@/components/status-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { type BudgetState, formatHours } from "@/lib/budget";
import { BudgetForm } from "@/features/budget/budget-form";
import { ForbiddenError } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { getProjectBudget } from "@/server/services/budgets";
import { NotFoundError } from "@/server/services/errors";
import { getProject } from "@/server/services/pages";

export const metadata: Metadata = { title: "Budget · RuyaFlow" };

const STATE_CHIP: Record<BudgetState, Parameters<typeof StatusChip>[0]> = {
  on_track: { tone: "positive", label: "Within budget" },
  near_limit: { tone: "attention", label: "Near the limit" },
  over: { tone: "negative", label: "Over budget" },
  no_budget: { tone: "unknown", label: "No budget set" },
};

export default function BudgetPage({ params }: PageProps<"/projects/[projectId]/budget">) {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <BudgetView params={params} />
      </Suspense>
    </div>
  );
}

const monthLabel = (m: string) =>
  new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${m}-01T00:00:00Z`),
  );

async function BudgetView({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  let data;
  try {
    data = await getProjectBudget(ctx, projectId);
  } catch (e) {
    if (e instanceof ForbiddenError || e instanceof NotFoundError) notFound();
    throw e;
  }
  const project = await getProject(ctx, projectId);
  const s = data.summary;
  const pct = s.usedRatio === null ? null : Math.round(s.usedRatio * 100);
  const bar = pct === null ? 0 : Math.min(100, pct);
  const forecastOver = s.forecastMs !== null && s.budgetMs !== null && s.forecastMs > s.budgetMs;

  return (
    <>
      <Link
        href={`/projects/${projectId}`}
        className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-4" />
        {project.name}
      </Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight">Budget</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-muted">
            Hours used come only from recorded time — timers and imported records — never from
            estimates. Change requests agreed as billable are shown separately.
          </p>
        </div>
        <LiveRefresh />
      </div>

      <section aria-labelledby="usage" className="mt-6 rounded-2xl border bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="usage" className="text-base font-bold">
            {s.budget?.kind === "retainer" ? `Retainer · ${s.period.label}` : s.period.label}
          </h2>
          <StatusChip {...STATE_CHIP[s.state]} />
        </div>
        <p className="mt-3">
          <span className="text-2xl font-extrabold tabular-nums">{formatHours(s.used.ms)}</span>
          {s.budgetMs !== null && (
            <span className="text-ink-muted">
              {" "}
              of {formatHours(s.budgetMs)} used ({pct}%)
            </span>
          )}
        </p>
        {s.budgetMs !== null && (
          <div
            className="mt-2 h-2.5 overflow-hidden rounded-full bg-surface-muted"
            role="img"
            aria-label={`${pct}% of the budget used`}
          >
            <div
              className={
                s.state === "over"
                  ? "h-full bg-brand-orange"
                  : s.state === "near_limit"
                    ? "h-full bg-brand-yellow"
                    : "h-full bg-status-positive"
              }
              style={{ width: `${bar}%` }}
            />
          </div>
        )}
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {s.remainingMs !== null && (
            <div>
              <dt className="text-ink-muted">{s.remainingMs < 0 ? "Over by" : "Remaining"}</dt>
              <dd className="font-semibold tabular-nums">{formatHours(Math.abs(s.remainingMs))}</dd>
            </div>
          )}
          {s.budget?.kind === "retainer" && (
            <div>
              <dt className="text-ink-muted">At this pace by month end</dt>
              <dd className="font-semibold tabular-nums">
                {s.forecastMs === null ? "Too early to tell" : formatHours(s.forecastMs)}
                {forecastOver && (
                  <span className="ml-2 align-middle">
                    <StatusChip tone="attention" label="Likely to go over" />
                  </span>
                )}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-ink-muted">Backed by activity</dt>
            <dd className="font-semibold tabular-nums">{formatHours(s.used.verifiedMs)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Added by hand · imported</dt>
            <dd className="font-semibold tabular-nums">
              {formatHours(s.used.manualMs)} · {formatHours(s.used.importedMs)}
            </dd>
          </div>
        </dl>
        <p className="mt-4 text-sm">
          <span className="font-semibold">Billable extras:</span>{" "}
          {data.extras.count === 0
            ? "no billable change requests agreed."
            : `${data.extras.count} agreed change ${data.extras.count === 1 ? "request" : "requests"}, ${formatHours(data.extras.estimatedMinutes * 60_000)} estimated${data.extras.unestimated ? ` (${data.extras.unestimated} not estimated yet)` : ""} — billed outside the budget.`}
        </p>
        {data.note && <p className="mt-2 text-sm text-ink-muted">Note: {data.note}</p>}
        {s.budget && (
          <p className="mt-2 text-xs text-ink-muted">
            The project&apos;s PMs get an email and a notice when usage reaches{" "}
            {s.budget.alertPercent}% and if it goes over
            {s.budget.kind === "retainer" ? ", once each per month" : ", once each"}. Checked
            hourly.
          </p>
        )}
      </section>

      {data.canEdit ? (
        <div className="mt-4">
          <BudgetForm
            projectId={projectId}
            current={s.budget ? { ...s.budget, note: data.note } : null}
          />
        </div>
      ) : (
        !s.budget && (
          <p className="mt-4 text-sm text-ink-muted">The PM sets the project&apos;s budget.</p>
        )
      )}

      {s.months.length > 0 && (
        <section aria-labelledby="months" className="mt-8">
          <h2 id="months" className="text-base font-bold">
            By month
          </h2>
          <table className="mt-2 w-full max-w-xl text-left text-sm">
            <thead className="text-xs text-ink-muted">
              <tr>
                <th scope="col" className="py-1 font-semibold">
                  Month
                </th>
                <th scope="col" className="py-1 text-right font-semibold">
                  Hours
                </th>
                {s.budget?.kind === "retainer" && (
                  <th scope="col" className="py-1 pl-4 font-semibold">
                    Against the retainer
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {s.months.map((m) => (
                <tr key={m.month}>
                  <th scope="row" className="py-1.5 font-medium">
                    {monthLabel(m.month)}
                  </th>
                  <td className="py-1.5 text-right tabular-nums">{formatHours(m.ms)}</td>
                  {s.budget?.kind === "retainer" && (
                    <td className="py-1.5 pl-4">
                      {m.overBudget ? (
                        <StatusChip tone="negative" label="Over" />
                      ) : m.ms === 0 ? (
                        <span className="text-ink-muted">No time</span>
                      ) : (
                        <span className="text-ink-muted">Within</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div className="mt-8 grid gap-8 md:grid-cols-2">
        <Ranked title="By person" rows={s.byPerson} empty="No time recorded yet." />
        <Ranked title="By page" rows={s.byPage.slice(0, 12)} empty="No time on pages yet." />
      </div>
    </>
  );
}

function Ranked({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: { id: string; label: string; ms: number }[];
  empty: string;
}) {
  return (
    <section>
      <h2 className="text-base font-bold">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-1 text-sm text-ink-muted">{empty}</p>
      ) : (
        <ul className="mt-2 flex flex-col divide-y rounded-2xl border bg-surface text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2">
              <span className="truncate">{r.label}</span>
              <span className="font-semibold tabular-nums">{formatHours(r.ms)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
