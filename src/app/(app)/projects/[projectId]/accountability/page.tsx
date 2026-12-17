import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LiveRefresh } from "@/components/live-refresh";
import { StatusChip } from "@/components/status-chip";
import { Skeleton } from "@/components/ui/skeleton";
import type { AccItem, AccPerson } from "@/lib/accountability";
import { roleLabel } from "@/lib/roles";
import { isInternal } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { getProjectAccountability } from "@/server/services/accountability";
import { projectCtx } from "@/server/services/access";
import { getProject } from "@/server/services/pages";

export const metadata: Metadata = { title: "Who owes what · RuyaFlow" };

export default function AccountabilityPage({
  params,
}: PageProps<"/projects/[projectId]/accountability">) {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Accountability params={params} />
      </Suspense>
    </div>
  );
}

const KIND_LABEL: Record<AccItem["kind"], string> = {
  step: "Next step",
  bug: "Bug",
  retest: "Retest",
  task: "Task",
};

async function Accountability({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  const scoped = await projectCtx(ctx, projectId);
  if (!isInternal(scoped)) notFound();
  const [project, acc] = await Promise.all([
    getProject(ctx, projectId),
    getProjectAccountability(ctx, projectId),
  ]);
  const waiting = acc.people.reduce((n, p) => n + p.items.length, 0);
  const overdue = acc.people.reduce((n, p) => n + p.counts.overdue, 0);
  const working = acc.people.filter((p) => p.workingOn).length;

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
          <h1 className="text-xl font-extrabold tracking-tight">Who owes what</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-muted">
            Every open next step, bug and task, with the person accountable for it — worked out from
            who is assigned to each page, not typed in.
          </p>
        </div>
        <LiveRefresh />
      </div>

      <dl className="mt-5 grid gap-3 sm:grid-cols-4">
        <Stat label="Team members" value={String(acc.people.length)} />
        <Stat label="Items waiting" value={String(waiting)} />
        <Stat label="Overdue" value={String(overdue)} tone={overdue > 0 ? "negative" : undefined} />
        <Stat
          label={acc.showsTimers ? "Working right now" : "Unassigned"}
          value={String(acc.showsTimers ? working : acc.unassigned.length)}
        />
      </dl>

      {acc.unassigned.length > 0 && (
        <section
          aria-labelledby="unassigned"
          className="mt-6 rounded-2xl border bg-status-attention-soft px-4 py-3"
        >
          <h2 id="unassigned" className="font-bold">
            Nobody is accountable for {acc.unassigned.length}{" "}
            {acc.unassigned.length === 1 ? "item" : "items"}
          </h2>
          <p className="text-sm text-ink-muted">
            Assign someone to the role on the page (or the bug) so it has an owner.
          </p>
          <ItemList items={acc.unassigned} projectId={projectId} showRole />
        </section>
      )}

      <section aria-labelledby="people" className="mt-6">
        <h2 id="people" className="sr-only">
          By person
        </h2>
        <ul className="flex flex-col gap-3">
          {acc.people.map((p) => (
            <PersonCard key={p.userId} p={p} projectId={projectId} />
          ))}
        </ul>
      </section>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "negative" }) {
  return (
    <div className="rounded-2xl border bg-surface px-4 py-3">
      <dt className="text-xs font-semibold text-ink-muted">{label}</dt>
      <dd
        className={`mt-1 text-xl font-extrabold tabular-nums ${tone === "negative" ? "text-status-negative" : ""}`}
      >
        {value}
      </dd>
    </div>
  );
}

function PersonCard({ p, projectId }: { p: AccPerson; projectId: string }) {
  const role = roleLabel(p.role);
  return (
    <li className="rounded-2xl border bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1">
          <span className="font-bold">{p.name}</span>{" "}
          <span className="text-sm text-ink-muted">· {role}</span>
        </p>
        {p.workingOn && (
          <StatusChip
            tone={p.workingOn.state === "active" ? "progress" : "attention"}
            label={`${p.workingOn.state === "active" ? "Working on" : "Timer idle on"} ${p.workingOn.pageKey}: ${p.workingOn.item}`}
          />
        )}
        {p.counts.overdue > 0 && (
          <StatusChip tone="negative" label={`${p.counts.overdue} overdue`} />
        )}
        <span className="text-xs text-ink-muted tabular-nums">
          {p.counts.steps} steps · {p.counts.bugs} bugs
          {p.counts.severeBugs > 0 ? ` (${p.counts.severeBugs} critical/major)` : ""} ·{" "}
          {p.counts.tasks} tasks
        </span>
      </div>
      {p.items.length === 0 ? (
        <p className="mt-1 text-sm text-ink-muted">Nothing waiting on them.</p>
      ) : (
        <ItemList items={p.items} projectId={projectId} />
      )}
    </li>
  );
}

function ItemList({
  items,
  projectId,
  showRole = false,
}: {
  items: (AccItem & { role?: string })[];
  projectId: string;
  showRole?: boolean;
}) {
  return (
    <ul className="mt-2 flex flex-col divide-y rounded-xl border bg-surface text-[13px]">
      {items.map((i, n) => (
        <li key={n} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5">
          <span className="w-16 shrink-0 text-xs font-semibold text-ink-muted">
            {KIND_LABEL[i.kind]}
          </span>
          <Link
            href={`/projects/${projectId}?page=${i.pageId}`}
            className="shrink-0 font-semibold tabular-nums underline-offset-4 hover:underline"
          >
            {i.pageKey}
          </Link>
          <span className="min-w-0 flex-1">{i.label}</span>
          {showRole && i.role && (
            <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-semibold">
              Needs a {i.role}
            </span>
          )}
          {i.severity && (i.severity === "critical" || i.severity === "major") && (
            <StatusChip tone="negative" label={i.severity} />
          )}
          {i.overdue && <StatusChip tone="negative" label="Page overdue" />}
        </li>
      ))}
    </ul>
  );
}
