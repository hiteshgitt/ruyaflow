import { ArrowRight, Bug, ListChecks } from "lucide-react";
import Link from "next/link";
import { StatusChip } from "@/components/status-chip";
import { severityChip } from "@/lib/defects";
import { roleLabel } from "@/lib/roles";
import { PAGE_ROLE_SLOTS, isPageRoleSlot } from "@/lib/team";
import { myNextSteps } from "@/lib/workflow";
import type { Ctx } from "@/server/auth/permissions";
import type { DefectStatus, Role } from "@/server/db/schema/enums";
import type { DefectRow } from "@/server/services/defects";
import type { RegisterRow } from "@/server/services/pages";

const LIMIT = 6;
const TO_FIX = new Set<DefectStatus>(["open", "in_progress", "reopened"]);
const TO_RETEST = new Set<DefectStatus>(["fixed", "retest"]);

/**
 * What the signed-in person should do next on this project, by role: page steps from the gates,
 * plus bugs to fix (developers) or retest (QA). Internal users only.
 */
export function YourWork({
  ctx,
  projectRole = null,
  projectId,
  rows,
  bugs,
}: {
  ctx: Ctx;
  /** The viewer's discipline on this project (e.g. a PM who is also a developer here). */
  projectRole?: Role | null;
  projectId: string;
  rows: RegisterRow[];
  bugs: DefectRow[];
}) {
  const me = ctx.userId;
  const myRoles = [...new Set<Role>([ctx.role, ...(projectRole ? [projectRole] : [])])];
  const steps = rows.flatMap((r) => {
    // Slots I carry on this page: main holder or added beside them.
    const held = PAGE_ROLE_SLOTS.filter(
      (s) => r.assigned?.[s] === me || (r.alsoAssigned?.[s] ?? []).includes(me),
    );
    const roles = new Set<Role>(held);
    for (const role of myRoles) {
      // Once a lead has put someone on a page for your discipline, it's theirs, not the whole team's.
      if (isPageRoleSlot(role)) {
        if (!r.assigned?.[role] || held.includes(role)) roles.add(role);
      } else roles.add(role);
    }
    const isOwner = r.owner?.id === me;
    const seen = new Set<string>();
    return [...roles].flatMap((role) =>
      myNextSteps(r.nextSteps, role, isOwner)
        .filter((st) => !seen.has(st.code) && seen.add(st.code))
        .map((step) => ({ row: r, step })),
    );
  });
  const isDev = myRoles.includes("developer");
  const isQa = myRoles.includes("qa");
  const bugItems = bugs.filter(
    (b) =>
      (isDev && b.assigneeId === me && TO_FIX.has(b.status)) || (isQa && TO_RETEST.has(b.status)),
  );
  const bugHeading =
    isQa && !isDev
      ? "Fixed bugs waiting for your retest"
      : isQa
        ? "Bugs to fix or retest"
        : "Bugs assigned to you";
  const asLabel = myRoles.map((r) => roleLabel(r)).join(" · ");

  return (
    <section
      aria-labelledby="your-work"
      className="mb-4 rounded-2xl border border-border bg-surface p-4"
    >
      <h2 id="your-work" className="text-sm font-bold">
        Your work <span className="font-medium text-ink-muted">· as {asLabel}</span>
      </h2>
      {steps.length === 0 && bugItems.length === 0 ? (
        <p className="mt-1 text-sm text-ink-muted">
          Nothing is waiting on you on this project right now.
        </p>
      ) : (
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {steps.length > 0 && (
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
                <ListChecks aria-hidden className="size-3.5" />
                Pages waiting on you ({steps.length})
              </h3>
              <ul className="mt-1.5 flex flex-col">
                {steps.slice(0, LIMIT).map(({ row, step }) => (
                  <li key={`${row.id}-${step.code}`}>
                    <Link
                      href={`/projects/${projectId}?page=${row.id}`}
                      scroll={false}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-surface-muted"
                    >
                      <span className="font-semibold tabular-nums">{row.key}</span>
                      <span className="min-w-0 truncate">{row.name}</span>
                      <span className="ml-auto shrink-0 text-ink-muted">{step.label}</span>
                      <ArrowRight aria-hidden className="size-3.5 shrink-0 text-ink-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
              {steps.length > LIMIT && (
                <p className="mt-1 px-2 text-xs text-ink-muted">
                  and {steps.length - LIMIT} more in the table below
                </p>
              )}
            </div>
          )}
          {bugItems.length > 0 && (
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
                <Bug aria-hidden className="size-3.5" />
                {bugHeading} ({bugItems.length})
              </h3>
              <ul className="mt-1.5 flex flex-col">
                {bugItems.slice(0, LIMIT).map((b) => (
                  <li key={b.id}>
                    <Link
                      href={`/projects/${projectId}/bugs?show=all&bug=${b.key}`}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-surface-muted"
                    >
                      <span className="font-semibold tabular-nums">{b.key}</span>
                      <span className="min-w-0 truncate">{b.title}</span>
                      <span className="ml-auto shrink-0 text-ink-muted">{b.pageKey}</span>
                      <StatusChip {...severityChip(b.severity)} />
                    </Link>
                  </li>
                ))}
              </ul>
              {bugItems.length > LIMIT && (
                <Link
                  href={`/projects/${projectId}/bugs`}
                  className="mt-1 inline-block px-2 text-xs font-semibold text-brand-blue hover:underline"
                >
                  See all {bugItems.length} on the bug sheet
                </Link>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
