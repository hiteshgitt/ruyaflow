import { describe, expect, it } from "vitest";
import { type DocumentFile, groupDocuments } from "./documents";

let n = 0;
function file(p: Partial<DocumentFile> & Pick<DocumentFile, "seriesId">): DocumentFile {
  n += 1;
  return {
    id: `d${n}`,
    version: 1,
    category: "other",
    documentDate: null,
    note: null,
    fileName: `f${n}.pdf`,
    contentType: "application/pdf",
    size: 10,
    createdAt: new Date(2026, 0, n),
    supersededAt: null,
    uploadedBy: "Ana",
    ...p,
  };
}

const group = (files: DocumentFile[], cat: string) => {
  const g = groupDocuments(files).find((x) => x.category === cat);
  if (!g) throw new Error(`no group ${cat}`);
  return g;
};

describe("groupDocuments", () => {
  it("returns every category in display order, empty ones included", () => {
    const groups = groupDocuments([]);
    expect(groups.map((g) => g.category)).toEqual([
      "prd",
      "scope_of_work",
      "mom",
      "sitemap",
      "design_brief",
      "content",
      "contract",
      "other",
    ]);
    expect(groups.every((g) => g.series.length === 0)).toBe(true);
  });

  it("keeps the unsuperseded version current and lists earlier ones newest first", () => {
    const v1 = file({ seriesId: "s", category: "prd", supersededAt: new Date() });
    const v2 = file({ seriesId: "s", category: "prd", version: 2, supersededAt: new Date() });
    const v3 = file({ seriesId: "s", category: "prd", version: 3 });
    const prd = group([v1, v3, v2], "prd");
    expect(prd.series).toHaveLength(1);
    expect(prd.series[0]?.current.id).toBe(v3.id);
    expect(prd.series[0]?.earlier.map((f) => f.id)).toEqual([v2.id, v1.id]);
  });

  it("files a series under its current version's category", () => {
    const old = file({ seriesId: "s", category: "other", supersededAt: new Date() });
    const cur = file({ seriesId: "s", category: "scope_of_work", version: 2 });
    expect(group([old, cur], "other").series).toHaveLength(0);
    expect(group([old, cur], "scope_of_work").series[0]?.current.id).toBe(cur.id);
  });

  it("buckets minutes by meeting date, latest meeting first, regardless of upload order", () => {
    const a = file({ seriesId: "a", category: "mom", documentDate: "2026-03-02" });
    const b = file({ seriesId: "b", category: "mom", documentDate: "2026-03-09" });
    const c = file({ seriesId: "c", category: "mom", documentDate: "2026-03-02" });
    const mom = group([b, a, c], "mom");
    expect(mom.days?.map((d) => d.date)).toEqual(["2026-03-09", "2026-03-02"]);
    expect(mom.days?.[1]?.series.map((s) => s.current.id).sort()).toEqual([a.id, c.id].sort());
    expect(group([a], "prd").days).toBeNull();
  });

  it("puts undated minutes last instead of hiding them", () => {
    const dated = file({ seriesId: "a", category: "mom", documentDate: "2026-01-01" });
    const undated = file({ seriesId: "b", category: "mom" });
    expect(group([undated, dated], "mom").days?.map((d) => d.date)).toEqual([
      "2026-01-01",
      "undated",
    ]);
  });
});
