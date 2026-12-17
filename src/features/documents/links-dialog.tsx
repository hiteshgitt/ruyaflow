"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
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
import { Input } from "@/components/ui/input";
import type { DocumentLinks, SeriesLinks } from "@/server/services/documents";
import { setDocumentLinks } from "./actions";

/** Choose the pages (with where to look) and change requests a document applies to. */
export function LinksDialog({
  documentId,
  fileName,
  current,
  options,
  onClose,
}: {
  documentId: string;
  fileName: string;
  current: SeriesLinks | undefined;
  options: Pick<DocumentLinks, "pages" | "changes">;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pages, setPages] = useState<Map<string, string>>(
    () => new Map(current?.pages.map((p) => [p.id, p.note ?? ""])),
  );
  const [changes, setChanges] = useState<Set<string>>(
    () => new Set(current?.changes.map((c) => c.id)),
  );
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const shownPages = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return options.pages;
    return options.pages.filter(
      (p) => pages.has(p.id) || `${p.key} ${p.name}`.toLowerCase().includes(q),
    );
  }, [filter, options.pages, pages]);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await setDocumentLinks({
        documentId,
        pages: [...pages].map(([pageId, note]) => ({ pageId, note })),
        changeRequestIds: [...changes],
      });
      if (!res.ok) return setError(res.error);
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>What does {fileName} apply to?</DialogTitle>
          <DialogDescription>
            Linked documents show on each page&apos;s panel and on change requests. Links stay with
            new versions of this document.
          </DialogDescription>
        </DialogHeader>
        <form id="doc-links" onSubmit={save} className="flex flex-col gap-5 text-sm">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-semibold">
              Pages <span className="font-normal text-ink-muted">({pages.size} linked)</span>
            </legend>
            {options.pages.length === 0 ? (
              <p className="text-ink-muted">This project has no pages yet.</p>
            ) : (
              <>
                {options.pages.length > 8 && (
                  <Input
                    aria-label="Filter pages"
                    placeholder="Filter pages by ID or name"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                )}
                <ul className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-xl border">
                  {shownPages.map((p) => {
                    const on = pages.has(p.id);
                    return (
                      <li key={p.id} className="px-3 py-2">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            className="size-4 accent-ink"
                            checked={on}
                            onChange={(e) =>
                              setPages((prev) => {
                                const next = new Map(prev);
                                if (e.target.checked) next.set(p.id, "");
                                else next.delete(p.id);
                                return next;
                              })
                            }
                          />
                          <span className="font-semibold tabular-nums">{p.key}</span>
                          <span className="truncate">{p.name}</span>
                        </label>
                        {on && (
                          <Input
                            className="mt-1.5 h-8"
                            aria-label={`Where to look in the document for ${p.key}`}
                            placeholder="Where to look, e.g. §3.2 pricing table (optional)"
                            maxLength={300}
                            value={pages.get(p.id) ?? ""}
                            onChange={(e) =>
                              setPages((prev) => new Map(prev).set(p.id, e.target.value))
                            }
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-semibold">
              Change requests{" "}
              <span className="font-normal text-ink-muted">({changes.size} linked)</span>
            </legend>
            {options.changes.length === 0 ? (
              <p className="text-ink-muted">No change requests logged yet.</p>
            ) : (
              <ul className="flex max-h-48 flex-col divide-y overflow-y-auto rounded-xl border">
                {options.changes.map((c) => (
                  <li key={c.id} className="px-3 py-2">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-ink"
                        checked={changes.has(c.id)}
                        onChange={(e) =>
                          setChanges((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(c.id);
                            else next.delete(c.id);
                            return next;
                          })
                        }
                      />
                      <span className="font-semibold tabular-nums">{c.key}</span>
                      <span className="truncate">{c.title}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>
          {error && <FormAlert>{error}</FormAlert>}
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="doc-links" disabled={pending}>
            Save links
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
