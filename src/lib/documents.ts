import type { DocumentCategory } from "@/server/db/schema/enums";

/** Display order on the Documents page: scope-defining material first, "Other" last. */
export const DOCUMENT_CATEGORY_ORDER: readonly DocumentCategory[] = [
  "prd",
  "scope_of_work",
  "mom",
  "sitemap",
  "design_brief",
  "content",
  "contract",
  "other",
];

export const DOCUMENT_CATEGORY_LABEL: Record<DocumentCategory, string> = {
  prd: "PRD & requirements",
  scope_of_work: "Scope of work",
  mom: "Minutes of meeting",
  sitemap: "Sitemap",
  design_brief: "Design brief",
  content: "Content",
  contract: "Contract & commercials",
  other: "Other",
};

export const DOCUMENT_CATEGORY_HINT: Record<DocumentCategory, string> = {
  prd: "Product requirements and functional specs.",
  scope_of_work: "What is in and out of scope, as agreed with the client.",
  mom: "Minutes from client and team meetings, by meeting date.",
  sitemap: "Page lists and site structure.",
  design_brief: "Brand guidelines, references and design direction.",
  content: "Copy decks, content briefs and asset lists.",
  contract: "Contracts, quotes, change orders and invoices.",
  other: "Anything that doesn't fit the types above.",
};

/** Categories whose absence is worth showing even when empty. */
export const EXPECTED_CATEGORIES: ReadonlySet<DocumentCategory> = new Set([
  "prd",
  "scope_of_work",
  "mom",
  "sitemap",
]);

export const needsDocumentDate = (c: DocumentCategory) => c === "mom";

export type DocumentFile = {
  id: string;
  seriesId: string;
  version: number;
  category: DocumentCategory;
  documentDate: string | null;
  note: string | null;
  fileName: string;
  contentType: string;
  size: number;
  createdAt: Date;
  supersededAt: Date | null;
  uploadedBy: string | null;
};

/** One document with its history: `current` is the live version, `earlier` newest first. */
export type DocumentSeries<T extends DocumentFile = DocumentFile> = {
  seriesId: string;
  current: T;
  earlier: T[];
};

export type MeetingDay<T extends DocumentFile = DocumentFile> = {
  date: string;
  series: DocumentSeries<T>[];
};

export type DocumentGroup<T extends DocumentFile = DocumentFile> = {
  category: DocumentCategory;
  series: DocumentSeries<T>[];
  /** Only for minutes: the same series bucketed by meeting date, latest meeting first. */
  days: MeetingDay<T>[] | null;
};

/**
 * Group live (non-deleted) files into series and categories. The current version is the one
 * not superseded (highest version as a fallback); the series' category and date come from it.
 */
export function groupDocuments<T extends DocumentFile>(files: T[]): DocumentGroup<T>[] {
  const bySeries = new Map<string, T[]>();
  for (const f of files) {
    const list = bySeries.get(f.seriesId);
    if (list) list.push(f);
    else bySeries.set(f.seriesId, [f]);
  }

  const series: DocumentSeries<T>[] = [];
  for (const [seriesId, list] of bySeries) {
    const sorted = [...list].sort((a, b) => b.version - a.version);
    const current = sorted.find((f) => !f.supersededAt) ?? sorted[0];
    if (!current) continue;
    series.push({ seriesId, current, earlier: sorted.filter((f) => f !== current) });
  }
  series.sort((a, b) => b.current.createdAt.getTime() - a.current.createdAt.getTime());

  return DOCUMENT_CATEGORY_ORDER.map((category) => {
    const inCat = series.filter((s) => s.current.category === category);
    return {
      category,
      series: inCat,
      days: category === "mom" ? byMeetingDay(inCat) : null,
    };
  });
}

function byMeetingDay<T extends DocumentFile>(series: DocumentSeries<T>[]): MeetingDay<T>[] {
  const days = new Map<string, DocumentSeries<T>[]>();
  for (const s of series) {
    // The DB requires a date for minutes; "undated" only guards legacy or hand-edited rows.
    const key = s.current.documentDate ?? "undated";
    const list = days.get(key);
    if (list) list.push(s);
    else days.set(key, [s]);
  }
  return [...days.entries()]
    .map(([date, list]) => ({ date, series: list }))
    .sort((a, b) =>
      a.date === "undated" ? 1 : b.date === "undated" ? -1 : b.date.localeCompare(a.date),
    );
}
