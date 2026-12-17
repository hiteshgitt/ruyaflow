"use client";

import { FilePlus2, History, Link2, MoreHorizontal, Pencil, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useState, useTransition } from "react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DOCUMENT_CATEGORY_HINT,
  DOCUMENT_CATEGORY_LABEL,
  DOCUMENT_CATEGORY_ORDER,
  type DocumentGroup,
  type DocumentSeries,
  EXPECTED_CATEGORIES,
  groupDocuments,
  needsDocumentDate,
} from "@/lib/documents";
import { DOCUMENT_ACCEPT, MAX_DOCUMENT_BYTES, formatBytes } from "@/lib/uploads";
import type { DocumentCategory } from "@/server/db/schema/enums";
import type { DocumentLinks, ProjectDocumentRow } from "@/server/services/documents";
import { LinksDialog } from "./links-dialog";
import {
  deleteProjectDocument,
  updateProjectDocument,
  uploadDocumentVersion,
  uploadProjectDocuments,
} from "@/features/projects/actions";

type Row = ProjectDocumentRow;
type Dialogs =
  | { kind: "upload"; category: DocumentCategory | null }
  | { kind: "version"; doc: Row }
  | { kind: "edit"; doc: Row }
  | { kind: "delete"; doc: Row; isOnly: boolean }
  | { kind: "links"; doc: Row }
  | null;

const LinksContext = createContext<DocumentLinks["bySeries"]>({});

const textareaClass =
  "rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none";

/** A calendar date (YYYY-MM-DD) shown as-is, never shifted by the viewer's time zone. */
function formatDay(day: string, weekday = false) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: weekday ? "short" : undefined,
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

function formatUploaded(d: Date) {
  return new Date(d).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function DocumentsView({
  projectId,
  files,
  links,
  canEdit,
}: {
  projectId: string;
  files: Row[];
  links: DocumentLinks;
  canEdit: boolean;
}) {
  const [dialog, setDialog] = useState<Dialogs>(null);
  const groups = groupDocuments(files);
  const total = groups.reduce((n, g) => n + g.series.length, 0);
  const visible = groups.filter((g) => g.series.length > 0 || EXPECTED_CATEGORIES.has(g.category));

  return (
    <LinksContext.Provider value={links.bySeries}>
      <div className="mt-6 flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Document types">
            <ul className="flex flex-wrap gap-2">
              {visible.map((g) => (
                <li key={g.category}>
                  <a
                    href={`#docs-${g.category}`}
                    className="inline-flex items-center gap-1.5 rounded-full border bg-surface px-3 py-1 text-[13px] font-semibold hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                  >
                    {DOCUMENT_CATEGORY_LABEL[g.category]}
                    <span className="text-ink-muted tabular-nums">{g.series.length}</span>
                    {g.series.length === 0 && <span className="sr-only">(none yet)</span>}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          {canEdit && (
            <Button onClick={() => setDialog({ kind: "upload", category: null })}>
              <Upload aria-hidden />
              Upload documents
            </Button>
          )}
        </div>

        {total === 0 && (
          <p className="text-sm text-ink-muted">
            No documents yet.
            {canEdit ? " Start with the PRD, scope of work and sitemap." : ""}
          </p>
        )}

        {visible.map((g) => (
          <CategorySection
            key={g.category}
            group={g}
            canEdit={canEdit}
            onAdd={() => setDialog({ kind: "upload", category: g.category })}
            onAction={setDialog}
          />
        ))}

        {dialog?.kind === "upload" && (
          <UploadDialog
            projectId={projectId}
            initialCategory={dialog.category}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog?.kind === "version" && (
          <VersionDialog doc={dialog.doc} onClose={() => setDialog(null)} />
        )}
        {dialog?.kind === "edit" && <EditDialog doc={dialog.doc} onClose={() => setDialog(null)} />}
        {dialog?.kind === "delete" && (
          <DeleteDialog doc={dialog.doc} isOnly={dialog.isOnly} onClose={() => setDialog(null)} />
        )}
        {dialog?.kind === "links" && (
          <LinksDialog
            documentId={dialog.doc.id}
            fileName={dialog.doc.fileName}
            current={links.bySeries[dialog.doc.seriesId]}
            options={links}
            onClose={() => setDialog(null)}
          />
        )}
      </div>
    </LinksContext.Provider>
  );
}

function CategorySection({
  group,
  canEdit,
  onAdd,
  onAction,
}: {
  group: DocumentGroup<Row>;
  canEdit: boolean;
  onAdd: () => void;
  onAction: (d: Dialogs) => void;
}) {
  const { category, series, days } = group;
  const headingId = `docs-${category}-heading`;
  const label = DOCUMENT_CATEGORY_LABEL[category];
  return (
    <section
      id={`docs-${category}`}
      aria-labelledby={headingId}
      className="scroll-mt-6 rounded-2xl border bg-surface p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={headingId} className="text-base font-bold">
            {label}{" "}
            <span className="font-semibold text-ink-muted tabular-nums">· {series.length}</span>
          </h2>
          <p className="mt-1 text-sm text-ink-muted">{DOCUMENT_CATEGORY_HINT[category]}</p>
        </div>
        {canEdit && (
          <Button variant="outline" size="sm" onClick={onAdd}>
            <FilePlus2 aria-hidden />
            Add <span className="sr-only">{label}</span>
          </Button>
        )}
      </div>

      {series.length === 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-dashed px-4 py-3 text-sm text-ink-muted">
          <StatusChip tone="unknown" label="Not uploaded" />
          No {label.toLowerCase()} shared with the team yet.
        </div>
      ) : days ? (
        <ol className="mt-3 flex flex-col gap-4">
          {days.map((day) => (
            <li key={day.date}>
              <h3 className="text-sm font-semibold">
                {day.date === "undated" ? (
                  "No meeting date"
                ) : (
                  <time dateTime={day.date}>{formatDay(day.date, true)}</time>
                )}{" "}
                <span className="font-medium text-ink-muted tabular-nums">
                  · {day.series.length} {day.series.length === 1 ? "file" : "files"}
                </span>
              </h3>
              <SeriesList
                series={day.series}
                canEdit={canEdit}
                onAction={onAction}
                showDate={false}
              />
            </li>
          ))}
        </ol>
      ) : (
        <SeriesList series={series} canEdit={canEdit} onAction={onAction} showDate />
      )}
    </section>
  );
}

function SeriesList({
  series,
  canEdit,
  onAction,
  showDate,
}: {
  series: DocumentSeries<Row>[];
  canEdit: boolean;
  onAction: (d: Dialogs) => void;
  showDate: boolean;
}) {
  return (
    <ul className="mt-2 flex flex-col divide-y rounded-xl border">
      {series.map((s) => (
        <li key={s.seriesId} className="px-4 py-2.5 text-[13px]">
          <FileLine
            doc={s.current}
            current
            hasHistory={s.earlier.length > 0}
            showDate={showDate}
            canEdit={canEdit}
            onAction={onAction}
            isOnly={s.earlier.length === 0}
          />
          <AppliesTo seriesId={s.seriesId} />
          {s.earlier.length > 0 && (
            <details className="mt-1.5">
              <summary className="inline-flex cursor-pointer items-center gap-1 rounded-full text-xs font-semibold text-ink-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none">
                <History aria-hidden className="size-3.5" />
                {s.earlier.length} earlier {s.earlier.length === 1 ? "version" : "versions"}
              </summary>
              <ul className="mt-1.5 flex flex-col gap-1.5 border-l-2 pl-3">
                {s.earlier.map((d) => (
                  <li key={d.id}>
                    <FileLine
                      doc={d}
                      current={false}
                      hasHistory
                      showDate={false}
                      canEdit={canEdit}
                      onAction={onAction}
                      isOnly={false}
                    />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

function FileLine({
  doc,
  current,
  hasHistory,
  showDate,
  canEdit,
  onAction,
  isOnly,
}: {
  doc: Row;
  current: boolean;
  hasHistory: boolean;
  showDate: boolean;
  canEdit: boolean;
  onAction: (d: Dialogs) => void;
  isOnly: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <a
        href={`/api/documents/${doc.id}`}
        target="_blank"
        rel="noopener"
        className={`min-w-0 flex-1 truncate underline underline-offset-4 ${current ? "font-semibold" : "text-ink-muted"}`}
      >
        {doc.fileName}
      </a>
      {hasHistory && (
        <StatusChip
          tone={current ? "positive" : "neutral"}
          label={current ? `v${doc.version} · current` : `v${doc.version} · superseded`}
        />
      )}
      {showDate && doc.documentDate && (
        <span className="text-ink-muted">
          Dated <time dateTime={doc.documentDate}>{formatDay(doc.documentDate)}</time>
        </span>
      )}
      <span className="text-ink-muted tabular-nums">{formatBytes(doc.size)}</span>
      <span className="text-ink-muted">
        {doc.uploadedBy ?? "Former member"} ·{" "}
        <time dateTime={new Date(doc.createdAt).toISOString()}>
          {formatUploaded(doc.createdAt)}
        </time>
      </span>
      {canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm">
              <MoreHorizontal aria-hidden />
              <span className="sr-only">Actions for {doc.fileName}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {current && (
              <DropdownMenuItem onSelect={() => onAction({ kind: "version", doc })}>
                <Upload aria-hidden />
                Upload new version
              </DropdownMenuItem>
            )}
            {current && (
              <DropdownMenuItem onSelect={() => onAction({ kind: "links", doc })}>
                <Link2 aria-hidden />
                Link to pages or change requests
              </DropdownMenuItem>
            )}
            {current && (
              <DropdownMenuItem onSelect={() => onAction({ kind: "edit", doc })}>
                <Pencil aria-hidden />
                Edit type, date or note
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => onAction({ kind: "delete", doc, isOnly })}>
              <Trash2 aria-hidden />
              Delete this file
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {doc.note && <p className="w-full whitespace-pre-wrap text-ink-muted">“{doc.note}”</p>}
    </div>
  );
}

function CategoryFields({
  idPrefix,
  category,
  setCategory,
  date,
  setDate,
  note,
  setNote,
}: {
  idPrefix: string;
  category: DocumentCategory | null;
  setCategory: (c: DocumentCategory) => void;
  date: string;
  setDate: (d: string) => void;
  note: string;
  setNote: (n: string) => void;
}) {
  const dated = category ? needsDocumentDate(category) : false;
  return (
    <>
      <Field id={`${idPrefix}-category`} label="Document type">
        <Select
          value={category ?? undefined}
          onValueChange={(v) => setCategory(v as DocumentCategory)}
        >
          <SelectTrigger id={`${idPrefix}-category`} aria-required>
            <SelectValue placeholder="Choose a type" />
          </SelectTrigger>
          <SelectContent>
            {DOCUMENT_CATEGORY_ORDER.map((c) => (
              <SelectItem key={c} value={c}>
                {DOCUMENT_CATEGORY_LABEL[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${idPrefix}-date`} label={dated ? "Meeting date" : "Document date (optional)"}>
        <Input
          id={`${idPrefix}-date`}
          type="date"
          value={date}
          required={dated}
          aria-required={dated}
          onChange={(e) => setDate(e.target.value)}
        />
      </Field>
      <Field id={`${idPrefix}-note`} label="Note (optional)">
        <textarea
          id={`${idPrefix}-note`}
          rows={2}
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={dated ? "Weekly status call with the client" : "Signed by the client"}
          className={textareaClass}
        />
      </Field>
    </>
  );
}

function useSubmit(onClose: () => void) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(fn: () => Promise<{ ok: true } | { ok: false; error: string }>) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) return setError(res.error);
      onClose();
      router.refresh();
    });
  }
  return { error, setError, pending, submit };
}

function UploadDialog({
  projectId,
  initialCategory,
  onClose,
}: {
  projectId: string;
  initialCategory: DocumentCategory | null;
  onClose: () => void;
}) {
  const [category, setCategory] = useState<DocumentCategory | null>(initialCategory);
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const { error, setError, pending, submit } = useSubmit(onClose);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (!category) return setError("Choose what kind of document this is");
    if (needsDocumentDate(category) && !date) return setError("Add the meeting date");
    if (files.length === 0) return setError("Choose at least one file");
    const big = files.find((f) => f.size > MAX_DOCUMENT_BYTES);
    if (big) return setError(`${big.name} is over ${formatBytes(MAX_DOCUMENT_BYTES)}`);
    fd.set("projectId", projectId);
    fd.set("category", category);
    fd.set("documentDate", date);
    fd.set("note", note);
    submit(() => uploadProjectDocuments(fd));
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload documents</DialogTitle>
          <DialogDescription>
            Visible to the internal team only, never to the client. Every file in this upload gets
            the same type, date and note.
          </DialogDescription>
        </DialogHeader>
        <form id="doc-upload" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <CategoryFields
            idPrefix="du"
            category={category}
            setCategory={setCategory}
            date={date}
            setDate={setDate}
            note={note}
            setNote={setNote}
          />
          <FileField multiple />
          {error && <FormAlert>{error}</FormAlert>}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="doc-upload" disabled={pending}>
            {pending ? "Uploading…" : "Upload"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FileField({ multiple }: { multiple: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="doc-files" className="text-sm font-semibold">
        {multiple ? "Files" : "File"}
      </label>
      <input
        id="doc-files"
        name="files"
        type="file"
        multiple={multiple}
        accept={DOCUMENT_ACCEPT}
        aria-describedby="doc-files-hint"
        className="text-sm file:mr-3 file:rounded-full file:border file:bg-surface file:px-3 file:py-1 file:text-sm file:font-semibold"
      />
      <p id="doc-files-hint" className="text-xs text-ink-muted">
        PDF, images, Word, Excel or PowerPoint · up to {formatBytes(MAX_DOCUMENT_BYTES)}
        {multiple ? " each" : ""}
      </p>
    </div>
  );
}

function VersionDialog({ doc, onClose }: { doc: Row; onClose: () => void }) {
  const [note, setNote] = useState("");
  const { error, setError, pending, submit } = useSubmit(onClose);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const file = fd.get("files");
    if (!(file instanceof File) || file.size === 0) return setError("Choose a file");
    if (file.size > MAX_DOCUMENT_BYTES)
      return setError(`${file.name} is over ${formatBytes(MAX_DOCUMENT_BYTES)}`);
    fd.set("documentId", doc.id);
    fd.set("note", note);
    submit(() => uploadDocumentVersion(fd));
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New version of {doc.fileName}</DialogTitle>
          <DialogDescription>
            This becomes version {doc.version + 1}. Version {doc.version} stays available under
            earlier versions.
          </DialogDescription>
        </DialogHeader>
        <form id="doc-version" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <FileField multiple={false} />
          <Field id="dv-note" label="What changed? (optional)">
            <textarea
              id="dv-note"
              rows={2}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={textareaClass}
            />
          </Field>
          {error && <FormAlert>{error}</FormAlert>}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="doc-version" disabled={pending}>
            {pending ? "Uploading…" : "Upload version"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ doc, onClose }: { doc: Row; onClose: () => void }) {
  const [category, setCategory] = useState<DocumentCategory | null>(doc.category);
  const [date, setDate] = useState(doc.documentDate ?? "");
  const [note, setNote] = useState(doc.note ?? "");
  const { error, setError, pending, submit } = useSubmit(onClose);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!category) return setError("Choose what kind of document this is");
    if (needsDocumentDate(category) && !date) return setError("Add the meeting date");
    submit(() => updateProjectDocument({ documentId: doc.id, category, documentDate: date, note }));
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit {doc.fileName}</DialogTitle>
          <DialogDescription>
            Type and date apply to every version of this document; the note to this file only.
          </DialogDescription>
        </DialogHeader>
        <form id="doc-edit" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <CategoryFields
            idPrefix="de"
            category={category}
            setCategory={setCategory}
            date={date}
            setDate={setDate}
            note={note}
            setNote={setNote}
          />
          {error && <FormAlert>{error}</FormAlert>}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="doc-edit" disabled={pending}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  doc,
  isOnly,
  onClose,
}: {
  doc: Row;
  isOnly: boolean;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const { error, pending, submit } = useSubmit(onClose);
  const current = !doc.supersededAt;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {doc.fileName}?</DialogTitle>
          <DialogDescription>
            {isOnly
              ? "The document disappears from this project. The deletion is kept in the audit log."
              : current
                ? "The previous version becomes current again. The deletion is kept in the audit log."
                : "This earlier version is removed from the history. The deletion is kept in the audit log."}
          </DialogDescription>
        </DialogHeader>
        <form
          id="doc-delete"
          onSubmit={(e) => {
            e.preventDefault();
            submit(() => deleteProjectDocument({ documentId: doc.id, reason }));
          }}
          className="flex flex-col gap-4"
        >
          <Field id="dd-reason" label="Reason (optional)">
            <textarea
              id="dd-reason"
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Uploaded to the wrong project"
              className={textareaClass}
            />
          </Field>
          {error && <FormAlert>{error}</FormAlert>}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="doc-delete" variant="destructive" disabled={pending}>
            Delete file
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pages and change requests this document applies to, under its current version. */
function AppliesTo({ seriesId }: { seriesId: string }) {
  const l = useContext(LinksContext)[seriesId];
  if (!l || (l.pages.length === 0 && l.changes.length === 0)) return null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-ink-muted">Applies to</span>
      {l.pages.map((p) => (
        <span
          key={p.id}
          title={p.note ? `${p.name} — ${p.note}` : p.name}
          className="rounded-full border px-2 py-0.5 font-semibold tabular-nums"
        >
          {p.key}
          <span className="sr-only">
            {" "}
            {p.name}
            {p.note ? `, ${p.note}` : ""}
          </span>
        </span>
      ))}
      {l.changes.map((c) => (
        <span
          key={c.id}
          title={c.title}
          className="rounded-full border border-dashed px-2 py-0.5 font-semibold tabular-nums"
        >
          {c.key}
          <span className="sr-only"> {c.title}</span>
        </span>
      ))}
    </p>
  );
}
