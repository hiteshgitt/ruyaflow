"use client";

import Link from "next/link";
import { DOCUMENT_CATEGORY_LABEL } from "@/lib/documents";
import type { changeRequestDocuments } from "@/server/services/documents";

import { CircleAlert, Download, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  CR_SOURCE_LABEL,
  CR_TYPE_LABEL,
  crChip,
  formatMinutes,
  parseHours,
} from "@/lib/change-requests";
import { STAGE_LABEL } from "@/lib/display";
import {
  CHANGE_REQUEST_SOURCES,
  CHANGE_REQUEST_TYPES,
  type ChangeRequestSource,
  type ChangeRequestType,
} from "@/server/db/schema/enums";
import type { ChangeRequestList, ChangeRequestRow } from "@/server/services/change-requests";
import {
  completeChangeRequest,
  createChangeRequest,
  decideChangeRequest,
  estimateChangeRequest,
  updateChangeRequest,
} from "./actions";

type Filter = "all" | "action" | "authorized" | "done" | "rejected";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "action", label: "Needs action" },
  { value: "authorized", label: "Authorized" },
  { value: "done", label: "Done" },
  { value: "rejected", label: "Rejected" },
];

const textareaClass =
  "rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none";

const day = (d: Date | null) =>
  d
    ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
    : "—";

const SCOPE_LABEL: Record<string, string> = {
  design: "design approval",
  qa: "QA sign-off",
  client: "client approval",
  release: "release approval",
  internal: "internal review",
  seo: "SEO sign-off",
};

type CrDocuments = Awaited<ReturnType<typeof changeRequestDocuments>>;

export function ChangesView({
  projectId,
  data,
  documents,
}: {
  projectId: string;
  data: ChangeRequestList;
  documents: CrDocuments;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ edit: ChangeRequestRow | null } | null>(null);
  const { rows, totals, can } = data;

  const shown = useMemo(
    () =>
      rows.filter((r) =>
        filter === "all" ? true : filter === "action" ? r.status === "open" : r.status === filter,
      ),
    [rows, filter],
  );
  const selected = rows.find((r) => r.id === openId) ?? null;

  return (
    <div className="mt-5 flex flex-col gap-4">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Needs estimate"
          value={String(totals.needsEstimate)}
          hint={`${totals.open - totals.needsEstimate} awaiting the PM's decision`}
        />
        <Stat
          label="Authorized · done"
          value={`${totals.authorized} · ${totals.done}`}
          hint={`${totals.rejected} rejected`}
        />
        <Stat
          label="Billable hours (estimate vs tracked)"
          value={`${formatMinutes(totals.billableEstimateMin)} / ${formatMinutes(totals.billableActualMin)}`}
          hint="Authorized and done requests only"
        />
        <Stat
          label="Schedule impact"
          value={`+${totals.scheduleImpactDays} ${totals.scheduleImpactDays === 1 ? "day" : "days"}`}
          hint="From authorized and done requests"
        />
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={`rounded-full border px-3 py-1 text-[13px] font-semibold focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none ${
                filter === f.value ? "bg-ink text-ink-inverse" : "bg-surface hover:bg-surface-muted"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" asChild>
            <a href={`/projects/${projectId}/changes/export`}>
              <Download aria-hidden />
              Export CSV
            </a>
          </Button>
          {can.write && (
            <Button onClick={() => setDialog({ edit: null })}>
              <Plus aria-hidden />
              Log change request
            </Button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed bg-surface px-5 py-8 text-center text-sm text-ink-muted">
          No change requests yet. When the client asks for something beyond the agreed plan, log it
          here so its cost and time are visible before anyone starts.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-surface">
          <table className="w-full text-[13px]">
            <thead className="bg-surface-muted text-left text-xs font-semibold text-ink-muted">
              <tr>
                {[
                  "Change",
                  "Type",
                  "Pages",
                  "Status",
                  "Estimate",
                  "Tracked",
                  "Tasks",
                  "Logged",
                ].map((h) => (
                  <th key={h} scope="col" className="px-4 py-2.5 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setOpenId(r.id)}
                  className="cursor-pointer align-top hover:bg-surface-muted"
                >
                  <td className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenId(r.id);
                      }}
                      className="text-left focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                    >
                      <span className="font-semibold tabular-nums">{r.key}</span>{" "}
                      <span className="font-semibold underline-offset-4 hover:underline">
                        {r.title}
                      </span>
                    </button>
                    <div className="text-xs text-ink-muted">
                      {CR_SOURCE_LABEL[r.source]}
                      {r.requestedByName ? ` · ${r.requestedByName}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{CR_TYPE_LABEL[r.type]}</td>
                  <td className="px-4 py-2.5">
                    {r.pages.length === 0 ? (
                      <span className="text-ink-muted">None picked</span>
                    ) : (
                      <span className="tabular-nums">{r.pages.map((p) => p.key).join(", ")}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <StatusChip {...crChip(r)} />
                    {!r.billable && <div className="mt-1 text-xs text-ink-muted">Not billable</div>}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap tabular-nums">
                    {formatMinutes(r.estimateMinutes)}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap tabular-nums">
                    <Tracked r={r} />
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap tabular-nums">
                    {r.tasks.total === 0 ? "—" : `${r.tasks.done}/${r.tasks.total}`}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{day(r.createdAt)}</td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-ink-muted">
                    Nothing with this status.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <Sheet open={!!selected} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent className="w-full gap-0 overflow-y-auto rounded-l-2xl bg-surface p-0 sm:max-w-[600px]">
          {selected && (
            <Detail
              key={selected.id}
              r={selected}
              can={can}
              projectId={projectId}
              documents={documents[selected.id] ?? []}
              onEdit={() => {
                setOpenId(null);
                setDialog({ edit: selected });
              }}
            />
          )}
        </SheetContent>
      </Sheet>

      {dialog && (
        <CrDialog
          projectId={projectId}
          pages={data.pages}
          edit={dialog.edit}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-2xl border bg-surface px-4 py-3">
      <dt className="text-xs font-semibold text-ink-muted">{label}</dt>
      <dd className="mt-1 text-xl font-extrabold tabular-nums">{value}</dd>
      <dd className="text-xs text-ink-muted">{hint}</dd>
    </div>
  );
}

function Tracked({ r }: { r: ChangeRequestRow }) {
  if (r.tasks.total === 0) return <span className="text-ink-muted">—</span>;
  const over = r.estimateMinutes !== null && r.actualMinutes > r.estimateMinutes;
  return (
    <span>
      <span className={over ? "font-semibold text-status-negative" : ""}>
        {formatMinutes(r.actualMinutes)}
        {over && <span className="sr-only"> (over estimate)</span>}
      </span>
      <span className="block text-xs text-ink-muted">
        {formatMinutes(r.verifiedMinutes)} verified
      </span>
    </span>
  );
}

function useAct() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function act(fn: () => Promise<{ ok: true } | { ok: false; error: string }>, after?: () => void) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) return setError(res.error);
      after?.();
      router.refresh();
    });
  }
  return { error, setError, pending, act };
}

function Detail({
  r,
  can,
  projectId,
  documents,
  onEdit,
}: {
  r: ChangeRequestRow;
  can: ChangeRequestList["can"];
  projectId: string;
  documents: CrDocuments[string];
  onEdit: () => void;
}) {
  const { error, setError, pending, act } = useAct();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const finished = r.pages.filter((p) => p.stage === "done");

  return (
    <>
      <SheetHeader className="border-b p-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums">
            {r.key}
          </span>
          <StatusChip {...crChip(r)} />
          <span className="text-xs text-ink-muted">{CR_TYPE_LABEL[r.type]}</span>
        </div>
        <SheetTitle className="text-base">{r.title}</SheetTitle>
        <SheetDescription>
          {CR_SOURCE_LABEL[r.source]} request
          {r.requestedByName ? ` · ${r.requestedByName}` : ""} · logged by {r.loggedBy ?? "—"} on{" "}
          {day(r.createdAt)}
        </SheetDescription>
      </SheetHeader>

      <div className="flex flex-col gap-6 p-6 text-sm">
        {r.description && <p className="whitespace-pre-wrap">{r.description}</p>}

        <section>
          <h3 className="mb-2 text-xs font-bold tracking-wide text-ink-muted uppercase">
            Source documents
          </h3>
          {documents.length === 0 ? (
            <p className="text-ink-muted">
              None linked.{" "}
              <Link
                href={`/projects/${projectId}/documents`}
                className="font-semibold text-ink underline underline-offset-4"
              >
                Link minutes or briefs from Documents
              </Link>
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {documents.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/documents/${d.id}`}
                    target="_blank"
                    rel="noopener"
                    className="font-semibold underline underline-offset-4"
                  >
                    {d.fileName}
                  </a>
                  <span className="text-xs text-ink-muted">
                    {DOCUMENT_CATEGORY_LABEL[d.category]}
                    {d.version > 1 ? ` · v${d.version}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h3 className="mb-2 text-xs font-bold tracking-wide text-ink-muted uppercase">
            Affected pages
          </h3>
          {r.pages.length === 0 ? (
            <p className="text-ink-muted">No pages picked yet — needed before authorizing.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {r.pages.map((p) => (
                <li key={p.id} className="flex items-center gap-2">
                  <span className="font-semibold tabular-nums">{p.key}</span> {p.name}
                  <span className="text-xs text-ink-muted">· {STAGE_LABEL[p.stage]}</span>
                </li>
              ))}
            </ul>
          )}
          {(finished.length > 0 || r.standingApprovals.length > 0) && r.status === "open" && (
            <div className="mt-3 flex gap-2 rounded-lg bg-status-attention-soft px-3 py-2">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-status-attention" />
              <div>
                <p className="font-semibold">Impact on work already signed off</p>
                <ul className="mt-1 list-disc pl-4">
                  {finished.map((p) => (
                    <li key={p.id}>{p.key} is done — this reopens work on a finished page.</li>
                  ))}
                  {r.standingApprovals.map((a, i) => (
                    <li key={i}>
                      {a.pageKey}: the {SCOPE_LABEL[a.scope] ?? a.scope} will go back to review when
                      the new design or build lands.
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>

        <section>
          <h3 className="mb-2 text-xs font-bold tracking-wide text-ink-muted uppercase">Impact</h3>
          {r.status === "open" && can.write ? (
            <EstimateForm r={r} />
          ) : r.estimateMinutes === null ? (
            <p className="text-ink-muted">Not estimated.</p>
          ) : (
            <EstimateSummary r={r} />
          )}
        </section>

        {r.tasks.total > 0 && (
          <section>
            <h3 className="mb-2 text-xs font-bold tracking-wide text-ink-muted uppercase">
              Work and time
            </h3>
            <p>
              <span className="font-semibold tabular-nums">
                {r.tasks.done}/{r.tasks.total}
              </span>{" "}
              tasks done · <span className="font-semibold">{formatMinutes(r.actualMinutes)}</span>{" "}
              tracked against an estimate of {formatMinutes(r.estimateMinutes)} (
              {formatMinutes(r.verifiedMinutes)} verified by activity).
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              Tasks are on each page in the register, titled “{r.key}: …”.
            </p>
          </section>
        )}

        <section>
          <h3 className="mb-2 text-xs font-bold tracking-wide text-ink-muted uppercase">
            Decision
          </h3>
          {r.decidedAt ? (
            <p>
              {r.status === "rejected" ? "Rejected" : "Authorized"} by {r.decidedBy ?? "—"} on{" "}
              {day(r.decidedAt)}
              {r.decisionReason && (
                <span className="mt-1 block whitespace-pre-wrap text-ink-muted">
                  “{r.decisionReason}”
                </span>
              )}
              {r.completedAt && (
                <span className="mt-1 block">Marked done on {day(r.completedAt)}.</span>
              )}
            </p>
          ) : (
            <p className="text-ink-muted">
              {can.authorize
                ? "Authorize to create a task on each affected page, or reject with a reason."
                : "Waiting for the PM to authorize or reject."}
            </p>
          )}

          {can.authorize && r.status === "open" && !rejecting && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                disabled={pending}
                onClick={() => act(() => decideChangeRequest({ id: r.id, to: "authorized" }))}
              >
                Authorize
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => setRejecting(true)}>
                Reject…
              </Button>
            </div>
          )}
          {rejecting && r.status === "open" && (
            <form
              className="mt-3 flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!reason.trim()) return setError("Say why the change is rejected");
                act(
                  () => decideChangeRequest({ id: r.id, to: "rejected", reason }),
                  () => setRejecting(false),
                );
              }}
            >
              <Field id="cr-reason" label="Why is it rejected?">
                <textarea
                  id="cr-reason"
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className={textareaClass}
                />
              </Field>
              <div className="flex gap-2">
                <Button type="submit" variant="destructive" disabled={pending}>
                  Reject change
                </Button>
                <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {can.authorize && r.status === "authorized" && (
            <Button
              className="mt-3"
              variant="outline"
              disabled={pending}
              onClick={() => act(() => completeChangeRequest(r.id))}
            >
              Mark done
            </Button>
          )}
        </section>

        {can.write && r.status === "open" && (
          <Button variant="ghost" className="w-fit" onClick={onEdit}>
            Edit request or pages…
          </Button>
        )}
        <div aria-live="polite">{error && <FormAlert>{error}</FormAlert>}</div>
      </div>
    </>
  );
}

function EstimateSummary({ r }: { r: ChangeRequestRow }) {
  return (
    <div>
      <p>
        <span className="font-semibold">{formatMinutes(r.estimateMinutes)}</span>
        {r.scheduleImpactDays ? ` · +${r.scheduleImpactDays} days to the schedule` : ""} ·{" "}
        {r.billable ? "Billable" : "Not billable"}
      </p>
      {r.impact && <p className="mt-1 whitespace-pre-wrap text-ink-muted">{r.impact}</p>}
      {r.estimatedBy && (
        <p className="mt-1 text-xs text-ink-muted">
          Estimated by {r.estimatedBy} on {day(r.estimatedAt)}
        </p>
      )}
    </div>
  );
}

function EstimateForm({ r }: { r: ChangeRequestRow }) {
  const { error, setError, pending, act } = useAct();
  const [hours, setHours] = useState(
    r.estimateMinutes === null ? "" : String(Math.round((r.estimateMinutes / 60) * 100) / 100),
  );
  const [days, setDays] = useState(
    r.scheduleImpactDays === null ? "" : String(r.scheduleImpactDays),
  );
  const [billable, setBillable] = useState(r.billable);
  const [impact, setImpact] = useState(r.impact ?? "");
  const [saved, setSaved] = useState(false);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(false);
        const minutes = parseHours(hours);
        if (minutes === null) return setError("Enter the estimate in hours, e.g. 1.5 or 2h 30m");
        const d = days.trim() === "" ? null : Number(days);
        if (d !== null && (!Number.isInteger(d) || d < 0))
          return setError("Schedule impact is a whole number of days");
        act(
          () =>
            estimateChangeRequest({
              id: r.id,
              estimate: { estimateMinutes: minutes, scheduleImpactDays: d, billable, impact },
            }),
          () => setSaved(true),
        );
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`est-h-${r.id}`} label="Estimate (hours)">
          <Input
            id={`est-h-${r.id}`}
            value={hours}
            inputMode="decimal"
            placeholder="e.g. 3 or 2h 30m"
            onChange={(e) => setHours(e.target.value)}
          />
        </Field>
        <Field id={`est-d-${r.id}`} label="Schedule impact (days)">
          <Input
            id={`est-d-${r.id}`}
            value={days}
            inputMode="numeric"
            placeholder="0"
            onChange={(e) => setDays(e.target.value)}
          />
        </Field>
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={billable}
          onChange={(e) => setBillable(e.target.checked)}
          className="size-4 accent-ink"
        />
        Billable to the client
      </label>
      <Field id={`est-i-${r.id}`} label="Impact notes (optional)">
        <textarea
          id={`est-i-${r.id}`}
          rows={2}
          value={impact}
          onChange={(e) => setImpact(e.target.value)}
          placeholder="What else this touches: other pages, APIs, content"
          className={textareaClass}
        />
      </Field>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>
          {r.estimateMinutes === null ? "Save estimate" : "Update estimate"}
        </Button>
        {saved && <span className="text-sm font-semibold">Saved.</span>}
      </div>
      {error && <FormAlert>{error}</FormAlert>}
    </form>
  );
}

function CrDialog({
  projectId,
  pages,
  edit,
  onClose,
}: {
  projectId: string;
  pages: ChangeRequestList["pages"];
  edit: ChangeRequestRow | null;
  onClose: () => void;
}) {
  const { error, setError, pending, act } = useAct();
  const [title, setTitle] = useState(edit?.title ?? "");
  const [type, setType] = useState<ChangeRequestType | null>(edit?.type ?? null);
  const [source, setSource] = useState<ChangeRequestSource>(edit?.source ?? "client");
  const [requestedByName, setRequestedByName] = useState(edit?.requestedByName ?? "");
  const [description, setDescription] = useState(edit?.description ?? "");
  const [pageIds, setPageIds] = useState<Set<string>>(new Set(edit?.pages.map((p) => p.id)));
  const [hours, setHours] = useState("");
  const [billable, setBillable] = useState(true);
  const [query, setQuery] = useState("");
  const visible = pages.filter((p) =>
    `${p.key} ${p.name}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setError("Describe the change in a short title");
    if (!type) return setError("Choose the type of change");
    const input = {
      title,
      type,
      source,
      requestedByName,
      description,
      pageIds: [...pageIds],
    };
    if (edit) return act(() => updateChangeRequest({ id: edit.id, input }), onClose);
    let estimate = null;
    if (hours.trim()) {
      const minutes = parseHours(hours);
      if (minutes === null) return setError("Enter the estimate in hours, e.g. 1.5 or 2h 30m");
      estimate = { estimateMinutes: minutes, billable };
    }
    act(() => createChangeRequest({ projectId, input, estimate }), onClose);
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{edit ? `Edit ${edit.key}` : "Log change request"}</DialogTitle>
          <DialogDescription>
            Anything asked for beyond the agreed plan. The PM authorizes it once the impact is
            estimated.
          </DialogDescription>
        </DialogHeader>
        <form id="cr-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Field id="cr-title" label="What's the change?">
            <Input id="cr-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="cr-type" label="Type">
              <Select
                value={type ?? undefined}
                onValueChange={(v) => setType(v as ChangeRequestType)}
              >
                <SelectTrigger id="cr-type" aria-required>
                  <SelectValue placeholder="Choose a type" />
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
            <Field id="cr-source" label="Asked by">
              <Select value={source} onValueChange={(v) => setSource(v as ChangeRequestSource)}>
                <SelectTrigger id="cr-source">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHANGE_REQUEST_SOURCES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {CR_SOURCE_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field id="cr-by" label="Who asked, and how? (optional)">
            <Input
              id="cr-by"
              value={requestedByName}
              placeholder="Priya (client) on the 12 Dec call"
              onChange={(e) => setRequestedByName(e.target.value)}
            />
          </Field>
          <Field id="cr-desc" label="Details (optional)">
            <textarea
              id="cr-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={textareaClass}
            />
          </Field>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-sm font-semibold">
              Affected pages <span className="font-medium text-ink-muted">· {pageIds.size}</span>
            </legend>
            <Input
              aria-label="Filter pages"
              placeholder="Filter pages"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="max-h-48 overflow-y-auto rounded-lg border">
              {visible.length === 0 ? (
                <p className="px-3 py-2 text-sm text-ink-muted">No pages match.</p>
              ) : (
                visible.map((p) => (
                  <label
                    key={p.id}
                    className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-surface-muted"
                  >
                    <input
                      type="checkbox"
                      className="size-4 accent-ink"
                      checked={pageIds.has(p.id)}
                      onChange={(e) =>
                        setPageIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(p.id);
                          else next.delete(p.id);
                          return next;
                        })
                      }
                    />
                    <span className="font-semibold tabular-nums">{p.key}</span>
                    <span className="min-w-0 truncate">{p.name}</span>
                    <span className="ml-auto text-xs text-ink-muted">{STAGE_LABEL[p.stage]}</span>
                  </label>
                ))
              )}
            </div>
          </fieldset>
          {!edit && (
            <div className="grid items-end gap-4 sm:grid-cols-2">
              <Field id="cr-hours" label="Estimate in hours (optional, can add later)">
                <Input
                  id="cr-hours"
                  value={hours}
                  inputMode="decimal"
                  placeholder="e.g. 3 or 2h 30m"
                  onChange={(e) => setHours(e.target.value)}
                />
              </Field>
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-ink"
                  checked={billable}
                  onChange={(e) => setBillable(e.target.checked)}
                />
                Billable to the client
              </label>
            </div>
          )}
          {error && <FormAlert>{error}</FormAlert>}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="cr-form" disabled={pending}>
            {edit ? "Save changes" : "Log request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
