"use client";

import { ExternalLink, FileText, ImageIcon, Paperclip, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { parseAsString, useQueryStates } from "nuqs";
import { useEffect, useRef, useState, useTransition } from "react";
import { FormAlert } from "@/components/form-alert";
import { Field } from "@/components/field";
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
import type { Chip } from "@/lib/display";
import { relativeTime } from "@/lib/display";
import {
  BLOCKING_SEVERITIES,
  DEFECT_ACTION_LABEL,
  DEFECT_STATUS_LABEL,
  DEFECT_TRANSITIONS,
  defectNeedsReason,
  defectTransitionCaps,
  SEVERITY_LABEL,
  severityChip,
} from "@/lib/defects";
import { ATTACHMENT_ACCEPT, MAX_ATTACHMENTS_PER_UPLOAD, formatBytes } from "@/lib/uploads";
import { formatActive } from "@/lib/time";
import { TASK_CHANGED_EVENT } from "@/features/shell/running-task-chip";
import { pauseWork, startWork } from "@/features/timer/actions";
import {
  DEFECT_SEVERITIES,
  type DefectSeverity,
  type DefectStatus,
} from "@/server/db/schema/enums";
import type { DefectHistory, DefectRow, DefectSheet } from "@/server/services/defects";
import {
  assignBug,
  changeBugStatus,
  loadBugHistory,
  reportBug,
  uploadBugAttachments,
} from "./actions";

type Person = { id: string; name: string };
type PageOption = { id: string; key: string; name: string };

/** Suggestions only; QA can type any section name. */
const SECTIONS = [
  "Header",
  "Navigation",
  "Hero",
  "Body / content",
  "Form",
  "Footer",
  "Popup / modal",
  "Whole page",
];
const OPEN_STATUSES = new Set<DefectStatus>(["open", "in_progress", "reopened", "fixed", "retest"]);

function statusChip(s: DefectStatus): Chip {
  const tone =
    s === "closed"
      ? "positive"
      : s === "wont_fix"
        ? "neutral"
        : s === "fixed" || s === "retest"
          ? "progress"
          : "attention";
  return { tone, label: DEFECT_STATUS_LABEL[s] };
}

const filterParams = {
  page: parseAsString,
  show: parseAsString.withDefault("open"),
  severity: parseAsString,
  bug: parseAsString,
};

export function BugSheet({
  sheet,
  pages,
  people,
}: {
  sheet: DefectSheet;
  pages: PageOption[];
  people: Person[];
}) {
  const [{ page, show, severity, bug }, setFilters] = useQueryStates(filterParams);
  const rows = sheet.rows.filter(
    (r) =>
      r.key === bug ||
      ((!page || r.pageId === page) &&
        (show === "all" || OPEN_STATUSES.has(r.status)) &&
        (!severity || r.severity === severity)),
  );
  const focusedPage = pages.find((p) => p.id === page);
  const openCount = sheet.rows.filter((r) => OPEN_STATUSES.has(r.status)).length;

  return (
    <>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Which bugs"
          className="inline-flex rounded-full border bg-surface p-0.5"
        >
          {(["open", "all"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={show === v}
              onClick={() => void setFilters({ show: v })}
              className="rounded-full px-3 py-1 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none aria-pressed:bg-ink aria-pressed:text-white"
            >
              {v === "open" ? `Open (${openCount})` : `All (${sheet.rows.length})`}
            </button>
          ))}
        </div>
        <Select
          value={severity ?? "any"}
          onValueChange={(v) => void setFilters({ severity: v === "any" ? null : v })}
        >
          <SelectTrigger size="sm" className="w-40" aria-label="Severity">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any severity</SelectItem>
            {DEFECT_SEVERITIES.map((s) => (
              <SelectItem key={s} value={s}>
                {SEVERITY_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {focusedPage && (
          <span className="inline-flex items-center gap-1 rounded-full bg-status-progress-soft py-1 pr-1 pl-3 text-sm font-semibold text-status-progress">
            {focusedPage.key} · {focusedPage.name}
            <button
              type="button"
              onClick={() => void setFilters({ page: null })}
              aria-label="Show bugs for all pages"
              className="rounded-full p-0.5 hover:bg-surface focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </span>
        )}
        <div className="ml-auto">
          {sheet.can.report && (
            <ReportBugDialog pages={pages} people={people} defaultPageId={page ?? undefined} />
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="mt-3 rounded-2xl border-2 border-dashed bg-surface px-4 py-10 text-center text-sm text-ink-muted">
          {sheet.rows.length === 0 ? "No bugs reported yet." : "No bugs match these filters."}
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-2xl border bg-surface">
          <table className="w-full text-[13px]">
            <thead className="bg-surface-muted text-left text-xs font-semibold text-ink-muted">
              <tr>
                <th className="px-4 py-2.5">Bug</th>
                <th className="px-4 py-2.5">Page</th>
                <th className="px-4 py-2.5">Severity</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Assigned to</th>
                <th className="px-4 py-2.5">Found on</th>
                <th className="px-4 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <BugRow
                  key={r.id}
                  row={r}
                  can={sheet.can}
                  people={people}
                  highlight={r.key === bug}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function BugRow({
  row,
  can,
  people,
  highlight,
}: {
  row: DefectRow;
  can: DefectSheet["can"];
  people: Person[];
  highlight: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<DefectStatus | null>(null);
  const [reason, setReason] = useState("");
  const [expanded, setExpanded] = useState(highlight);
  const rowRef = useRef<HTMLTableRowElement>(null);

  // Arriving from a notification or register chip: bring the bug into view once.
  useEffect(() => {
    if (highlight) rowRef.current?.scrollIntoView({ block: "center" });
  }, [highlight]);

  const allowed = DEFECT_TRANSITIONS[row.status].filter((to) =>
    defectTransitionCaps(to, row.severity).every((cap) =>
      cap === "defect:write"
        ? can.work
        : cap === "defect:triage"
          ? can.triage
          : cap === "exception:approve"
            ? can.waiveBlocking
            : false,
    ),
  );

  function move(to: DefectStatus, why?: string) {
    if (defectNeedsReason(to) && !why) {
      setAsking(to);
      return;
    }
    setError(null);
    start(async () => {
      const res = await changeBugStatus({ defectId: row.id, to, reason: why });
      if (!res.ok) return setError(res.error);
      setAsking(null);
      setReason("");
      router.refresh();
    });
  }

  function assign(v: string) {
    setError(null);
    start(async () => {
      const res = await assignBug({ defectId: row.id, assigneeId: v === "none" ? null : v });
      if (!res.ok) return setError(res.error);
      router.refresh();
    });
  }

  return (
    <>
      <tr
        ref={rowRef}
        className={`border-t align-top ${highlight ? "bg-status-progress-soft/60 shadow-[inset_2px_0_0_var(--color-brand-blue)]" : ""}`}
      >
        <td className="px-4 py-2">
          <span className="font-semibold tabular-nums">{row.key}</span>
          <p className="max-w-xs">{row.title}</p>
          <p className="text-xs text-ink-muted">
            {row.section ? (
              <span className="font-semibold text-ink">{row.section}</span>
            ) : (
              "Section not given"
            )}{" "}
            · by {row.reporterName ?? "unknown"} · {relativeTime(row.createdAt)}
          </p>
          <BugTimer row={row} />
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((x) => !x)}
            className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-blue hover:underline"
          >
            {expanded ? "Hide details" : "Details"}
            {row.attachments.length > 0 && (
              <span className="inline-flex items-center gap-0.5 text-ink-muted">
                <Paperclip aria-hidden className="size-3" />
                {row.attachments.length}
                <span className="sr-only"> attachments</span>
              </span>
            )}
          </button>
        </td>
        <td className="px-4 py-2">
          <span className="font-semibold tabular-nums">{row.pageKey}</span> {row.pageName}
        </td>
        <td className="px-4 py-2">
          <StatusChip {...severityChip(row.severity)} />
        </td>
        <td className="px-4 py-2">
          <StatusChip {...statusChip(row.status)} />
        </td>
        <td className="px-4 py-2">
          {can.assign ? (
            <Select value={row.assigneeId ?? "none"} onValueChange={assign} disabled={pending}>
              <SelectTrigger size="sm" className="w-40" aria-label={`Assignee for ${row.key}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Unassigned</SelectItem>
                {people.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className={row.assigneeName ? "" : "text-ink-muted"}>
              {row.assigneeName ?? "Unassigned"}
            </span>
          )}
        </td>
        <td className="px-4 py-2">
          {row.buildUrl ? (
            <a
              href={row.buildUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-brand-blue hover:underline"
            >
              Staging v{row.buildVersion}
              <ExternalLink aria-hidden className="size-3.5" />
              <span className="sr-only">(opens in new tab)</span>
            </a>
          ) : (
            <StatusChip tone="unknown" label="No staging link" />
          )}
        </td>
        <td className="px-4 py-2">
          <div className="flex flex-wrap gap-1.5">
            {allowed.map((to) => (
              <Button
                key={to}
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => move(to)}
              >
                {DEFECT_ACTION_LABEL[to]}
              </Button>
            ))}
            {allowed.length === 0 && <span className="text-xs text-ink-muted">—</span>}
          </div>
          {asking && (
            <form
              className="mt-2 flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                move(asking, reason.trim());
              }}
            >
              <Input
                autoFocus
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={asking === "reopened" ? "Why reopen?" : "Why won't it be fixed?"}
                aria-label="Reason"
                className="h-8 w-48"
              />
              <Button size="sm" type="submit" disabled={pending || !reason.trim()}>
                Save
              </Button>
              <Button size="sm" variant="outline" type="button" onClick={() => setAsking(null)}>
                Cancel
              </Button>
            </form>
          )}
          {error && <p className="mt-1 text-xs font-semibold text-status-negative">{error}</p>}
        </td>
      </tr>
      {expanded && (
        <tr className="bg-surface-muted/50">
          <td colSpan={7} className="px-4 py-3">
            <dl className="grid gap-3 text-[13px] sm:grid-cols-2">
              <Detail label="Section" value={row.section ?? "Not given"} />
              {row.environment && <Detail label="Browser / device" value={row.environment} />}
              {row.steps && <Detail label="Steps to reproduce" value={row.steps} />}
              {row.expected && <Detail label="Expected" value={row.expected} />}
              {row.actual && <Detail label="What happened" value={row.actual} />}
            </dl>
            <Attachments row={row} canAdd={can.work} />
            {can.history && <History defectId={row.id} />}
          </td>
        </tr>
      )}
    </>
  );
}

function Attachments({ row, canAdd }: { row: DefectRow; canAdd: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function upload(files: FileList | null) {
    if (!files?.length) return;
    const fd = new FormData();
    fd.set("defectId", row.id);
    for (const f of files) fd.append("files", f);
    setError(null);
    start(async () => {
      const res = await uploadBugAttachments(fd);
      if (inputRef.current) inputRef.current.value = "";
      if (!res.ok) return setError(res.error);
      router.refresh();
    });
  }

  return (
    <section aria-label={`Attachments for ${row.key}`} className="mt-4">
      <h3 className="text-xs font-semibold text-ink-muted">Attachments</h3>
      {row.attachments.length === 0 ? (
        <p className="mt-1 text-[13px] text-ink-muted">No screenshots or files yet.</p>
      ) : (
        <ul className="mt-1.5 flex flex-wrap gap-2">
          {row.attachments.map((a) => (
            <li key={a.id}>
              <a
                href={`/api/attachments/${a.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full border bg-surface px-3 py-1 text-[13px] font-semibold hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
              >
                {a.contentType === "application/pdf" ? (
                  <FileText aria-hidden className="size-3.5" />
                ) : (
                  <ImageIcon aria-hidden className="size-3.5" />
                )}
                {a.fileName}
                <span className="font-medium text-ink-muted">{formatBytes(a.size)}</span>
                <span className="sr-only">(opens in new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <div className="mt-2">
          <input
            ref={inputRef}
            id={`files-${row.id}`}
            type="file"
            multiple
            accept={ATTACHMENT_ACCEPT}
            className="sr-only"
            onChange={(e) => upload(e.target.files)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => inputRef.current?.click()}
          >
            <Paperclip aria-hidden />
            {pending ? "Uploading…" : "Add files"}
          </Button>
          <span className="ml-2 text-xs text-ink-muted">
            PNG, JPG, WebP, GIF or PDF · up to 10 MB each
          </span>
        </div>
      )}
      {error && <p className="mt-1 text-xs font-semibold text-status-negative">{error}</p>}
    </section>
  );
}

const HISTORY_LABEL: Record<string, string> = {
  "defect.report": "Reported",
  "defect.status": "Status changed",
  "defect.assign": "Reassigned",
  "defect.attachment": "Files attached",
};

function describe(e: DefectHistory[number]): string {
  const after = (e.after ?? {}) as Record<string, unknown>;
  const before = (e.before ?? {}) as Record<string, unknown>;
  const status = (v: unknown) =>
    typeof v === "string" && v in DEFECT_STATUS_LABEL
      ? DEFECT_STATUS_LABEL[v as DefectStatus]
      : "?";
  switch (e.action) {
    case "defect.status":
      return `${status(before.status)} → ${status(after.status)}`;
    case "defect.attachment":
      return Array.isArray(after.files) ? after.files.join(", ") : "";
    case "defect.assign":
      return after.assigneeId ? "Assigned to someone new" : "Unassigned";
    default:
      return "";
  }
}

function History({ defectId }: { defectId: string }) {
  const [events, setEvents] = useState<DefectHistory | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadBugHistory(defectId).then((r) => {
      if (!live) return;
      if (r.ok) setEvents(r.data);
      else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [defectId]);

  return (
    <section aria-label="Bug history" className="mt-4">
      <h3 className="text-xs font-semibold text-ink-muted">History (audit log)</h3>
      {error ? (
        <p className="mt-1 text-xs font-semibold text-status-negative">{error}</p>
      ) : events === null ? (
        <p className="mt-1 text-[13px] text-ink-muted">Loading…</p>
      ) : events.length === 0 ? (
        <p className="mt-1 text-[13px] text-ink-muted">No recorded changes.</p>
      ) : (
        <ol className="mt-1.5 flex flex-col gap-1 text-[13px]">
          {events.map((e) => (
            <li key={e.id}>
              <span className="font-semibold">{HISTORY_LABEL[e.action] ?? e.action}</span>
              {describe(e) && <> · {describe(e)}</>}
              <span className="text-ink-muted">
                {" "}
                · {e.actorName ?? "System"} · {relativeTime(e.createdAt)}
              </span>
              {e.reason && <p className="text-ink-muted">“{e.reason}”</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold text-ink-muted">{label}</dt>
      <dd className="whitespace-pre-wrap">{value}</dd>
    </div>
  );
}

const textareaClass =
  "rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none";

function ReportBugDialog({
  pages,
  people,
  defaultPageId,
}: {
  pages: PageOption[];
  people: Person[];
  defaultPageId?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [pageId, setPageId] = useState(defaultPageId ?? "");
  const [severity, setSeverity] = useState<DefectSeverity>("minor");
  const [assigneeId, setAssigneeId] = useState("none");

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pageId) return setError("Pick the page the bug is on");
    const f = new FormData(e.currentTarget);
    const str = (k: string) => String(f.get(k) ?? "");
    setError(null);
    start(async () => {
      const res = await reportBug({
        pageId,
        severity,
        title: str("title"),
        steps: str("steps"),
        expected: str("expected"),
        actual: str("actual"),
        environment: str("environment"),
        section: str("section"),
        assigneeId: assigneeId === "none" ? null : assigneeId,
      });
      if (!res.ok) return setError(res.error);
      const files = f.getAll("files").filter((x): x is File => x instanceof File && x.size > 0);
      if (files.length) {
        const fd = new FormData();
        fd.set("defectId", res.data.id);
        for (const file of files) fd.append("files", file);
        const up = await uploadBugAttachments(fd);
        if (!up.ok) {
          // The bug exists; say so plainly rather than pretending nothing happened.
          setError(
            `${res.data.key} was reported, but the files weren't attached: ${up.error} Add them from the bug's details.`,
          );
          router.refresh();
          return;
        }
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setPageId(defaultPageId ?? "");
          setError(null);
        }
      }}
    >
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Report bug
      </Button>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Report a bug</DialogTitle>
          <DialogDescription>
            It&apos;s linked to the page&apos;s current staging version. Critical and major bugs
            block QA sign-off.
          </DialogDescription>
        </DialogHeader>
        <form id="report-bug" onSubmit={submit} className="flex flex-col gap-3">
          <Field id="bug-page" label="Page">
            <Select value={pageId} onValueChange={setPageId}>
              <SelectTrigger id="bug-page" className="w-full">
                <SelectValue placeholder="Choose a page" />
              </SelectTrigger>
              <SelectContent>
                {pages.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.key} · {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
            <Field id="bug-title" label="What's wrong?">
              <Input
                id="bug-title"
                name="title"
                required
                maxLength={200}
                placeholder="Menu overlaps logo on mobile"
              />
            </Field>
            <Field id="bug-section" label="Section of the page">
              <Input
                id="bug-section"
                name="section"
                list="bug-sections"
                maxLength={120}
                placeholder="Header"
              />
              <datalist id="bug-sections">
                {SECTIONS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="bug-severity" label="Severity">
              <Select value={severity} onValueChange={(v) => setSeverity(v as DefectSeverity)}>
                <SelectTrigger id="bug-severity" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DEFECT_SEVERITIES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {SEVERITY_LABEL[s]}
                      {BLOCKING_SEVERITIES.has(s) ? " (blocks QA)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="bug-assignee" label="Assign to">
              <Select value={assigneeId} onValueChange={setAssigneeId}>
                <SelectTrigger id="bug-assignee" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unassigned</SelectItem>
                  {people.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field id="bug-steps" label="Steps to reproduce (optional)">
            <textarea id="bug-steps" name="steps" rows={3} className={textareaClass} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="bug-expected" label="Expected (optional)">
              <textarea id="bug-expected" name="expected" rows={2} className={textareaClass} />
            </Field>
            <Field id="bug-actual" label="What happened (optional)">
              <textarea id="bug-actual" name="actual" rows={2} className={textareaClass} />
            </Field>
          </div>
          <Field id="bug-env" label="Browser / device (optional)">
            <Input
              id="bug-env"
              name="environment"
              maxLength={200}
              placeholder="Safari, iPhone 15"
            />
          </Field>
          <Field
            id="bug-files"
            label={`Screenshots / files (optional, up to ${MAX_ATTACHMENTS_PER_UPLOAD})`}
          >
            <input
              id="bug-files"
              name="files"
              type="file"
              multiple
              accept={ATTACHMENT_ACCEPT}
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm file:mr-3 file:rounded-full file:border-0 file:bg-surface-muted file:px-3 file:py-1 file:text-sm file:font-semibold focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
            />
            <span className="text-xs text-ink-muted">
              PNG, JPG, WebP, GIF or PDF · up to 10 MB each
            </span>
          </Field>
          {error && <FormAlert>{error}</FormAlert>}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="report-bug" disabled={pending}>
            Report bug
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Start/Pause a fix (assignee) or retest (QA) timer on one bug, with total clocked time. */
function BugTimer({ row }: { row: DefectRow }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { clockedMs, running, canTime } = row.timer;
  if (!canTime && clockedMs === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
      {clockedMs > 0 && (
        <span className="text-ink-muted tabular-nums">{formatActive(clockedMs)} clocked</span>
      )}
      {running && <StatusChip tone="progress" label="Your timer is running" />}
      {canTime && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2"
          disabled={pending}
          aria-label={`${running ? "Pause" : "Start"} timer on ${row.key}`}
          onClick={() =>
            start(async () => {
              setError(null);
              const target = { kind: "bug" as const, defectId: row.id };
              const r = running ? await pauseWork(target) : await startWork(target);
              if (!r.ok) setError(r.error);
              window.dispatchEvent(new Event(TASK_CHANGED_EVENT));
              router.refresh();
            })
          }
        >
          {running ? "Pause" : "Start timer"}
        </Button>
      )}
      {error && <span className="font-semibold text-status-negative">{error}</span>}
    </div>
  );
}
