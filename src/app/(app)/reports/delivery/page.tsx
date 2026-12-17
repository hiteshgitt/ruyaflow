import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMinutes } from "@/lib/change-requests";
import {
  type ProjectInsights,
  type Rate,
  type Sample,
  formatDays,
  formatPercent,
} from "@/lib/delivery-insights";
import { getCtx } from "@/server/auth/session";
import { getDeliveryInsights } from "@/server/services/delivery-insights";

export const metadata: Metadata = { title: "Delivery insights · RuyaFlow" };

export default function DeliveryInsightsPage() {
  return (
    <div className="flex w-full flex-1 flex-col px-4 py-8 sm:px-6">
      <Link
        href="/reports"
        className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Reports
      </Link>
      <Suspense fallback={<Skeleton className="mt-4 h-96 rounded-2xl" />}>
        <Insights />
      </Suspense>
    </div>
  );
}

const hours = (s: Sample) => (s.value === null ? "—" : formatDays(s.value / 24));
const ratio = (s: Sample) => (s.value === null ? "—" : `${Math.round(s.value * 100)}%`);

async function Insights() {
  const { ctx } = await getCtx();
  const { projects, overall } = await getDeliveryInsights(ctx);
  return (
    <>
      <h1 className="mt-2 text-xl font-extrabold tracking-tight">Delivery insights</h1>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        How pages move from design to done, where they wait, how often work comes back, and how
        quickly clients decide. Built only from recorded stage moves, client reviews and change
        requests. Medians; <span className="font-semibold">n</span> is how many pages or decisions
        each number is based on.
      </p>
      {!overall ? (
        <p className="mt-6 rounded-2xl border-2 border-dashed px-6 py-12 text-center text-sm text-ink-muted">
          Delivery insights are for project managers, business analysts and team leads.
        </p>
      ) : (
        <>
          <Overview i={overall} />
          <ProjectTable rows={projects} />
        </>
      )}
    </>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-2xl border bg-surface px-4 py-3">
      <dt className="text-xs font-semibold text-ink-muted">{label}</dt>
      <dd className="mt-1 text-xl font-extrabold tabular-nums">{value}</dd>
      <dd className="text-xs text-ink-muted">{note}</dd>
    </div>
  );
}

const nNote = (s: Sample, what: string) => (s.n === 0 ? "No data yet" : `n = ${s.n} ${what}`);
const rNote = (r: Rate, what: string) => (r.of === 0 ? "No data yet" : `${r.n} of ${r.of} ${what}`);

function Overview({ i }: { i: ProjectInsights }) {
  return (
    <section aria-labelledby="overall" className="mt-6">
      <h2 id="overall" className="text-base font-bold">
        All your projects
      </h2>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          label="Pages done"
          value={`${i.pages.done} / ${i.pages.total}`}
          note="Across the projects listed below"
        />
        <Tile
          label="Cycle time, added → done"
          value={formatDays(i.cycleDays.value)}
          note={nNote(i.cycleDays, "finished pages")}
        />
        <Tile
          label="First-pass QA"
          value={formatPercent(i.firstPassQa)}
          note={rNote(i.firstPassQa, "pages passed QA first time")}
        />
        <Tile
          label="Pages sent back at least once"
          value={formatPercent(i.reworkRate)}
          note={rNote(i.reworkRate, "pages that moved")}
        />
        <Tile
          label="Client decision time"
          value={hours(i.clientTurnaroundHours)}
          note={nNote(i.clientTurnaroundHours, "client decisions")}
        />
        <Tile
          label="Client approved first time"
          value={formatPercent(i.firstTimeApproval)}
          note={rNote(i.firstTimeApproval, "pages")}
        />
        <Tile
          label="Waiting on the client"
          value={String(i.clientWaiting.count)}
          note={
            i.clientWaiting.oldestDays === null
              ? "Nothing waiting"
              : `Longest wait ${formatDays(i.clientWaiting.oldestDays)}`
          }
        />
        <Tile
          label="Change requests: tracked vs estimate"
          value={ratio(i.estimateAccuracy)}
          note={
            i.estimateAccuracy.n === 0
              ? "No finished requests yet"
              : `n = ${i.estimateAccuracy.n} · billable ${formatMinutes(i.changes.billableActualMin)} tracked`
          }
        />
      </dl>
    </section>
  );
}

function Cell({ value, n }: { value: string; n: string }) {
  return (
    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
      {value}
      <span className="block text-xs text-ink-muted">{n}</span>
    </td>
  );
}

function ProjectTable({
  rows,
}: {
  rows: Awaited<ReturnType<typeof getDeliveryInsights>>["projects"];
}) {
  const cols = [
    "Project",
    "Done",
    "Cycle",
    "Design",
    "Development",
    "QA",
    "Internal review",
    "Sent back",
    "First-pass QA",
    "Client decides in",
    "Client OK first time",
    "Waiting on client",
    "Changes (billable est / tracked)",
  ];
  return (
    <section aria-labelledby="per-project" className="mt-8">
      <h2 id="per-project" className="text-base font-bold">
        Per project
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        Stage columns are the median days a page spends in that stage, rework included.
      </p>
      <div className="mt-3 overflow-x-auto rounded-2xl border bg-surface">
        <table className="w-full text-[13px]">
          <thead className="bg-surface-muted text-left text-xs font-semibold text-ink-muted">
            <tr>
              {cols.map((c, idx) => (
                <th
                  key={c}
                  scope="col"
                  className={`px-3 py-2.5 whitespace-nowrap ${idx === 0 ? "sticky left-0 bg-surface-muted" : ""}`}
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map(({ id, name, status, insights: i }) => (
              <tr key={id} className="align-top">
                <th scope="row" className="sticky left-0 bg-surface px-3 py-2.5 text-left">
                  <Link
                    href={`/projects/${id}`}
                    className="font-semibold underline-offset-4 hover:underline"
                  >
                    {name}
                  </Link>
                  {status !== "active" && (
                    <span className="block text-xs font-medium text-ink-muted">
                      {status.replace("_", " ")}
                    </span>
                  )}
                </th>
                <Cell value={`${i.pages.done}/${i.pages.total}`} n="pages" />
                <Cell value={formatDays(i.cycleDays.value)} n={`n = ${i.cycleDays.n}`} />
                {(["design", "development", "qa", "internal_review"] as const).map((s) => (
                  <Cell
                    key={s}
                    value={formatDays(i.stageDays[s].value)}
                    n={`n = ${i.stageDays[s].n}`}
                  />
                ))}
                <Cell
                  value={formatPercent(i.reworkRate)}
                  n={`${i.reworkRate.n}/${i.reworkRate.of}`}
                />
                <Cell
                  value={formatPercent(i.firstPassQa)}
                  n={`${i.firstPassQa.n}/${i.firstPassQa.of}`}
                />
                <Cell
                  value={hours(i.clientTurnaroundHours)}
                  n={`n = ${i.clientTurnaroundHours.n}`}
                />
                <Cell
                  value={formatPercent(i.firstTimeApproval)}
                  n={`${i.firstTimeApproval.n}/${i.firstTimeApproval.of}`}
                />
                <Cell
                  value={String(i.clientWaiting.count)}
                  n={
                    i.clientWaiting.oldestDays === null
                      ? "—"
                      : `oldest ${formatDays(i.clientWaiting.oldestDays)}`
                  }
                />
                <Cell
                  value={`${formatMinutes(i.changes.billableEstimateMin)} / ${formatMinutes(i.changes.billableActualMin)}`}
                  n={`${i.changes.authorized + i.changes.done} agreed · ${i.changes.open} open`}
                />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
