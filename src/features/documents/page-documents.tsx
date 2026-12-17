"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DOCUMENT_CATEGORY_LABEL } from "@/lib/documents";
import type { PageDocuments } from "@/server/services/documents";
import { loadPageDocuments } from "./actions";

type Doc = PageDocuments["projectWide"][number] & { note?: string | null };

/**
 * The documents that apply to this page — linked ones first, with where to look — and the
 * project-wide PRD, scope and design brief. Internal team only (the service returns nothing else).
 */
export function PageDocumentsSection({ pageId, projectId }: { pageId: string; projectId: string }) {
  const [data, setData] = useState<PageDocuments | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    loadPageDocuments(pageId).then((res) => {
      if (stale) return;
      if (res.ok) setData(res.data);
      else setError(res.error);
    });
    return () => {
      stale = true;
    };
  }, [pageId]);

  if (!data) return <p className="text-sm text-ink-muted">{error ?? "Loading documents…"}</p>;

  const all = `/projects/${projectId}/documents`;
  if (data.linked.length === 0 && data.projectWide.length === 0)
    return (
      <p className="text-sm text-ink-muted">
        No documents for this page yet.{" "}
        <Link href={all} className="font-semibold text-ink underline underline-offset-4">
          Open Documents
        </Link>{" "}
        to upload the PRD or link a brief to this page.
      </p>
    );

  return (
    <div className="flex flex-col gap-3 text-sm">
      {data.linked.length > 0 && <DocList title="For this page" docs={data.linked} />}
      {data.projectWide.length > 0 && <DocList title="Project-wide" docs={data.projectWide} />}
      {data.linked.length === 0 && (
        <p className="text-ink-muted">Nothing linked to this page specifically.</p>
      )}
      <Link href={all} className="w-fit text-xs font-semibold underline underline-offset-4">
        All project documents
      </Link>
    </div>
  );
}

function DocList({ title, docs }: { title: string; docs: Doc[] }) {
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-semibold text-ink-muted">{title}</h4>
      <ul className="flex flex-col divide-y rounded-xl border">
        {docs.map((d) => (
          <li key={d.id} className="px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <a
                href={`/api/documents/${d.id}`}
                target="_blank"
                rel="noopener"
                className="min-w-0 truncate font-semibold underline underline-offset-4"
              >
                {d.fileName}
              </a>
              <span className="text-xs text-ink-muted">
                {DOCUMENT_CATEGORY_LABEL[d.category]}
                {d.version > 1 ? ` · v${d.version}` : ""}
              </span>
            </div>
            {d.note && <p className="mt-0.5 text-xs text-ink-muted">Look at: {d.note}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
