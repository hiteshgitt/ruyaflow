import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { StatusChip } from "@/components/status-chip";
import { LiveRefresh } from "@/components/live-refresh";
import { Skeleton } from "@/components/ui/skeleton";
import { STAGE_LABEL } from "@/lib/display";
import { TIMED_STAGES, formatActive, formatDuration, idleStopMs } from "@/lib/time";
import { ExportTimeControls } from "@/features/time/export-controls";
import { getCtx } from "@/server/auth/session";
import { getProject } from "@/server/services/pages";
import { getProjectTime } from "@/server/services/time";
import { canSeeTeamTime, listWorkingNow, type WorkingNow } from "@/server/services/team-time";
import { listImportedTime } from "@/server/services/past-import";

export const metadata: Metadata = { title: "Time on pages · RuyaFlow" };

export default function TimePage({ params }: PageProps<"/projects/[projectId]/time">) {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Time params={params} />
      </Suspense>
    </div>
  );
}

const th = "px-4 py-2.5 text-left text-xs font-bold tracking-wide text-ink-muted uppercase";
const td = "px-4 py-2.5 tabular-nums";

async function Time({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  const [project, allowed] = await Promise.all([
    getProject(ctx, projectId),
    canSeeTeamTime(ctx, projectId),
  ]);
  const back = (
    <Link
      href={`/projects/${projectId}`}
      className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink"
    >
      <ChevronLeft aria-hidden className="size-4" />
      {project.name}
    </Link>
  );
  if (!allowed)
    return (
      <>
        {back}
        <p className="mt-4 text-sm text-ink-muted">
          Only project managers, business analysts and team leads can see time across the project.
        </p>
      </>
    );

  const now = new Date();
  const [{ pages, people, taskPeople, doneWithoutStart }, working, imported] = await Promise.all([
    getProjectTime(ctx, projectId, now),
    listWorkingNow(ctx, projectId, now),
    listImportedTime(ctx, projectId),
  ]);
  const idleMinutes = Math.round(idleStopMs() / 60_000);

  return (
    <>
      {back}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-extrabold tracking-tight">Time on pages</h1>
        <LiveRefresh />
      </div>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Two clocks: <strong className="font-semibold text-ink">cycle time</strong> is calendar
        elapsed in each stage (waiting and weekends count).{" "}
        <strong className="font-semibold text-ink">Active time</strong> is Start/Pause sessions on
        tasks — switching work pauses the previous task. Estimates are labels; overtime still
        counts.
      </p>

      <WorkingNowTable rows={working} now={now} />

      <div className="mt-6">
        <ExportTimeControls
          baseHref={`/projects/${projectId}/time/export`}
          scopeLabel={project.name}
        />
      </div>

      <section aria-labelledby="by-page" className="mt-6">
        <h2 id="by-page" className="mb-2 text-base font-bold">
          By page
        </h2>
        <div className="overflow-x-auto rounded-2xl border bg-surface">
          <table className="w-full text-[13px]">
            <thead className="bg-surface-muted">
              <tr>
                <th scope="col" className={th}>
                  Page
                </th>
                {TIMED_STAGES.map((s) => (
                  <th key={s} scope="col" className={th}>
                    {STAGE_LABEL[s]}
                  </th>
                ))}
                <th scope="col" className={th}>
                  Rework
                </th>
                <th scope="col" className={th}>
                  Total
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pages.length === 0 && (
                <tr>
                  <td colSpan={TIMED_STAGES.length + 3} className={`${td} text-ink-muted`}>
                    No pages yet.
                  </td>
                </tr>
              )}
              {pages.map((p) => (
                <tr key={p.id}>
                  <th scope="row" className={`${td} text-left font-semibold`}>
                    <Link href={`/projects/${projectId}?page=${p.id}`} className="hover:underline">
                      <span className="text-ink-muted">{p.key}</span> {p.name}
                    </Link>
                  </th>
                  {TIMED_STAGES.map((s) => {
                    const t = p.totals[s];
                    const current = p.stage === s;
                    return (
                      <td key={s} className={td}>
                        {t.visits === 0 ? (
                          <span className="text-ink-muted">—</span>
                        ) : (
                          <>
                            {formatDuration(t.ms)}
                            {current && <span className="text-ink-muted"> so far</span>}
                          </>
                        )}
                      </td>
                    );
                  })}
                  <td className={td}>
                    {p.reworkRounds > 0 ? (
                      <StatusChip tone="attention" label={`${p.reworkRounds}×`} />
                    ) : (
                      <span className="text-ink-muted">None</span>
                    )}
                  </td>
                  <td className={td}>
                    {formatDuration(p.elapsedMs)}
                    {p.finishedAt ? (
                      <span className="text-ink-muted"> · done</span>
                    ) : (
                      <span className="text-ink-muted"> so far</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="by-person" className="mt-8">
        <h2 id="by-person" className="mb-1 text-base font-bold">
          By person
        </h2>
        <p className="mb-2 text-sm text-ink-muted">
          Each stretch is credited to whoever was assigned when it ended. Averages only count pages
          that have moved on from the stage.
        </p>
        <div className="overflow-x-auto rounded-2xl border bg-surface">
          <table className="w-full text-[13px]">
            <thead className="bg-surface-muted">
              <tr>
                <th scope="col" className={th}>
                  Person
                </th>
                <th scope="col" className={th}>
                  Stage
                </th>
                <th scope="col" className={th}>
                  Pages finished
                </th>
                <th scope="col" className={th}>
                  Avg per page
                </th>
                <th scope="col" className={th}>
                  In progress
                </th>
                <th scope="col" className={th}>
                  Rework stretches
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {people.length === 0 && (
                <tr>
                  <td colSpan={6} className={`${td} text-ink-muted`}>
                    No one has been assigned to a stage yet.
                  </td>
                </tr>
              )}
              {people.map((r) => (
                <tr key={`${r.personId}:${r.stage}`}>
                  <th scope="row" className={`${td} text-left font-semibold`}>
                    {r.name}
                  </th>
                  <td className={td}>{STAGE_LABEL[r.stage]}</td>
                  <td className={td}>{r.pagesFinished}</td>
                  <td className={td}>{formatDuration(r.avgMsPerPage)}</td>
                  <td className={td}>{r.pagesInProgress}</td>
                  <td className={td}>{r.reworkStretches}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="by-task" className="mt-8">
        <h2 id="by-task" className="mb-1 text-base font-bold">
          Active time (tasks, bugs and page work)
        </h2>
        <p className="mb-2 max-w-3xl text-sm text-ink-muted">
          Everyone times their own work: developers their tasks and bug fixes, QA their testing and
          retests, designers their design work, owners their review. Each Start/Pause session is
          credited to the person who ran it.{" "}
          <strong className="font-semibold text-ink">Clocked</strong> is Start to Pause.{" "}
          <strong className="font-semibold text-ink">Verified</strong> is the part backed by a
          once-a-minute activity check (keyboard or mouse on the computer when activity check is on,
          otherwise input in a RuyaFlow tab).{" "}
          <strong className="font-semibold text-ink">No activity data</strong> means the session
          sent no checks at all, so it is unknown rather than unverified. A timer with no activity
          for {idleMinutes} {idleMinutes === 1 ? "minute" : "minutes"} stops at the last activity.
          Corrections and time added by hand need a reason, are flagged, and added time never counts
          as verified.
          {doneWithoutStart > 0 &&
            ` ${doneWithoutStart} finished ${doneWithoutStart === 1 ? "task was" : "tasks were"} ticked without any session, so ${doneWithoutStart === 1 ? "its" : "their"} active time is unknown and left out.`}
        </p>
        <div className="overflow-x-auto rounded-2xl border bg-surface">
          <table className="w-full text-[13px]">
            <thead className="bg-surface-muted">
              <tr>
                {[
                  "Person",
                  "Items",
                  "Sessions",
                  "Clocked",
                  "Tasks · Bugs · Page work",
                  "Verified",
                  "Unverified",
                  "No activity data",
                  "Stopped: no activity",
                  "Adjusted",
                  "Added manually",
                  "Running now",
                  "Over estimate",
                ].map((h) => (
                  <th key={h} scope="col" className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {taskPeople.length === 0 && (
                <tr>
                  <td colSpan={13} className={`${td} text-ink-muted`}>
                    No timers have been started yet.
                  </td>
                </tr>
              )}
              {taskPeople.map((r) => (
                <tr key={r.personId}>
                  <th scope="row" className={`${td} text-left font-semibold`}>
                    {r.name}
                  </th>
                  <td className={td}>{r.tasksWorked}</td>
                  <td className={td}>{r.sessions}</td>
                  <td className={td}>{formatActive(r.clockedMs)}</td>
                  <td className={`${td} whitespace-nowrap`}>
                    {orDash(r.byKind.task)} · {orDash(r.byKind.bug)} · {orDash(r.byKind.stage)}
                  </td>
                  <td className={td}>
                    {formatActive(r.verifiedMs)}
                    {r.clockedMs - r.noDataMs > 0 && (
                      <span className="ml-1 text-ink-muted">
                        ({Math.round((r.verifiedMs / (r.clockedMs - r.noDataMs)) * 100)}% of
                        checked)
                      </span>
                    )}
                  </td>
                  <td className={td}>{r.unverifiedMs > 0 ? formatActive(r.unverifiedMs) : "—"}</td>
                  <td className={td}>{r.noDataMs > 0 ? formatActive(r.noDataMs) : "—"}</td>
                  <td className={td}>{r.idleStops}</td>
                  <td className={td}>{r.adjustedSessions}</td>
                  <td className={td}>{r.manualSessions}</td>
                  <td className={td}>{r.tasksRunning}</td>
                  <td className={td}>{r.tasksOverEstimate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {imported.length > 0 && <ImportedTimeTable rows={imported} />}
    </>
  );
}

function ImportedTimeTable({ rows }: { rows: Awaited<ReturnType<typeof listImportedTime>> }) {
  const total = rows.reduce((n, r) => n + r.minutes, 0);
  return (
    <section aria-labelledby="imported" className="mt-6">
      <h2 id="imported" className="text-base font-bold">
        Imported from past records · {formatDuration(total * 60_000)}
      </h2>
      <p className="mb-2 text-sm text-ink-muted">
        Hours written down before RuyaFlow (spreadsheets, ProofHub…). Not clocked and not verified,
        so they&rsquo;re kept out of the totals above.
      </p>
      <div className="overflow-x-auto rounded-2xl border bg-surface">
        <table className="w-full text-[13px]">
          <thead className="bg-surface-muted">
            <tr>
              <th className={th}>Page</th>
              <th className={th}>Person</th>
              <th className={th}>Role</th>
              <th className={th}>Hours</th>
              <th className={th}>Dates</th>
              <th className={th}>Source</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r, i) => (
              <tr key={i}>
                <td className={td}>
                  {r.pageKey ? `${r.pageKey} ${r.pageName ?? ""}` : "Whole project"}
                </td>
                <td className={td}>{r.person}</td>
                <td className={td}>{r.role ?? "—"}</td>
                <td className={td}>{formatDuration(r.minutes * 60_000)}</td>
                <td className={td}>
                  {r.startedOn || r.finishedOn
                    ? `${r.startedOn ?? "…"} → ${r.finishedOn ?? "…"}`
                    : "—"}
                </td>
                <td className={td}>
                  <StatusChip tone="unknown" label={`Imported · ${r.source}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Zero shows as a dash, not "Under 1 min". */
function orDash(ms: number) {
  return ms > 0 ? formatActive(ms) : "—";
}

const LIVE: Record<
  WorkingNow["state"],
  { tone: "progress" | "attention" | "unknown"; label: string; help: string }
> = {
  active: { tone: "progress", label: "Active", help: "Keyboard or mouse in use on the computer" },
  running: {
    tone: "progress",
    label: "Timer running",
    help: "RuyaFlow is open; activity check is off, so other apps can't be seen",
  },
  idle: { tone: "attention", label: "Idle", help: "No keyboard or mouse; the timer stops soon" },
  no_signal: {
    tone: "unknown",
    label: "No signal",
    help: "RuyaFlow closed, offline or the computer asleep",
  },
};

function WorkingNowTable({ rows, now }: { rows: WorkingNow[]; now: Date }) {
  return (
    <section aria-labelledby="working-now" className="mt-6">
      <h2 id="working-now" className="mb-1 text-base font-bold">
        Working now
      </h2>
      <p className="mb-2 text-sm text-ink-muted">
        Every running timer on this project, as of{" "}
        {now.toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Kolkata",
        })}{" "}
        IST. Reload for the latest.
      </p>
      <div className="overflow-x-auto rounded-2xl border bg-surface">
        <table className="w-full text-[13px]">
          <thead className="bg-surface-muted">
            <tr>
              {["Person", "Page", "Working on", "Since", "Running for", "Status"].map((h) => (
                <th key={h} scope="col" className={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className={`${td} text-ink-muted`}>
                  No timers running on this project right now.
                </td>
              </tr>
            )}
            {rows.map((w) => {
              const s = LIVE[w.state];
              const quiet = w.state === "idle" || w.state === "no_signal";
              return (
                <tr key={w.sessionId}>
                  <th scope="row" className={`${td} text-left font-semibold`}>
                    {w.name}
                  </th>
                  <td className={td}>
                    <Link href={`?page=${w.pageId}`} className="hover:underline">
                      <span className="text-ink-muted">{w.pageKey}</span> {w.pageName}
                    </Link>
                  </td>
                  <td className={td}>{w.item}</td>
                  <td className={td}>
                    {w.startedAt.toLocaleTimeString("en-IN", {
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: "Asia/Kolkata",
                    })}
                  </td>
                  <td className={td}>{formatActive(w.clockedMs)}</td>
                  <td className={td}>
                    <span title={s.help}>
                      <StatusChip
                        tone={s.tone}
                        label={
                          quiet
                            ? `${s.label} ${formatActive(now.getTime() - w.stateSince.getTime()).toLowerCase()}`
                            : s.label
                        }
                      />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
