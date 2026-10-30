"use client";

import { CircleAlert, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormAlert } from "@/components/form-alert";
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
import { Label } from "@/components/ui/label";
import { type DuplicatePage, parseSitemap } from "@/lib/sitemap";
import { addPages } from "./actions";

export function AddPagesDialog({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicatePage[]>([]);
  const [pending, start] = useTransition();
  const pages = parseSitemap(text);

  function save(list: typeof pages, allowDuplicates = false) {
    if (list.length === 0) return setError("Add at least one page");
    setError(null);
    start(async () => {
      const res = await addPages({ projectId, pages: list, allowDuplicates });
      if (!res.ok) return setError(res.error);
      if (res.data.duplicates.length > 0) return setDuplicates(res.data.duplicates);
      setText("");
      setDuplicates([]);
      setOpen(false);
      router.refresh();
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    save(pages);
  }

  /** Keeps the first of each repeated line and drops lines that already exist in the project. */
  function skipDuplicates() {
    const remaining = [...duplicates];
    const rest = pages.filter((p) => {
      const i = remaining.findIndex(
        (d) => d.name === p.name.trim() && d.path === (p.path?.trim() || null),
      );
      if (i === -1) return true;
      remaining.splice(i, 1);
      return false;
    });
    if (rest.length === 0) {
      setDuplicates([]);
      return setError("Every page in the list already exists, so nothing was added");
    }
    save(rest, true);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Add pages
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add pages</DialogTitle>
          <DialogDescription>
            One page per line, or paste a sitemap. Optional path and section after a bar:{" "}
            <code>About us | /about | Company</code>
          </DialogDescription>
        </DialogHeader>
        <form id="add-pages" onSubmit={submit} className="flex flex-col gap-1.5">
          <Label htmlFor="pages-text">Pages</Label>
          <textarea
            id="pages-text"
            rows={8}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setDuplicates([]);
            }}
            placeholder={"Home | /\nPricing | /pricing\nContact | /contact"}
            className="rounded-lg border border-border bg-surface px-3 py-2 font-mono text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
          />
          <p className="text-sm text-ink-muted tabular-nums" aria-live="polite">
            {pages.length} {pages.length === 1 ? "page" : "pages"} · each starts in Intake with a
            new page ID
          </p>
          {error && <FormAlert>{error}</FormAlert>}
          {duplicates.length > 0 && <DuplicateWarning duplicates={duplicates} />}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          {duplicates.length > 0 ? (
            <>
              <Button variant="outline" onClick={() => save(pages, true)} disabled={pending}>
                Create anyway
              </Button>
              <Button onClick={skipDuplicates} disabled={pending}>
                Skip duplicates
              </Button>
            </>
          ) : (
            <Button type="submit" form="add-pages" disabled={pending || pages.length === 0}>
              Add {pages.length || ""} {pages.length === 1 ? "page" : "pages"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DuplicateWarning({ duplicates }: { duplicates: DuplicatePage[] }) {
  return (
    <div
      role="alert"
      className="rounded-lg bg-status-attention-soft px-3 py-2 text-sm text-status-attention"
    >
      <p className="flex items-center gap-1.5 font-semibold">
        <CircleAlert aria-hidden className="size-4 shrink-0" />
        {duplicates.length === 1
          ? "1 page looks like a duplicate"
          : `${duplicates.length} pages look like duplicates`}
        . Nothing has been added yet.
      </p>
      <ul className="mt-1.5 flex max-h-40 flex-col gap-0.5 overflow-y-auto pl-5.5">
        {duplicates.map((d, i) => (
          <li key={i}>
            <span className="font-semibold">{d.name}</span>
            {d.existing
              ? ` — ${d.on === "path" ? "same path as" : "already exists as"} ${d.existing.key} ${d.existing.name}${d.existing.path ? ` (${d.existing.path})` : ""}`
              : ` — listed more than once (same ${d.on})`}
          </li>
        ))}
      </ul>
    </div>
  );
}
