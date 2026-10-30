import { describe, expect, it } from "vitest";
import {
  checklistProgress,
  DEFAULT_QA_CHECKS,
  DEFAULT_SEO_CHECKS,
  NOTE_REQUIRED,
} from "./checklists";

describe("checklistProgress", () => {
  it("is never complete when empty", () => {
    expect(checklistProgress([])).toEqual({ done: 0, total: 0, open: [], complete: false });
  });

  it("counts passed and excluded as done, and lists everything else by label", () => {
    const p = checklistProgress([
      { status: "passed", mandatory: true, label: "Bug fixes" },
      { status: "excluded", mandatory: true, label: "Structured data" },
      { status: "unavailable", mandatory: true, label: "Performance" },
      { status: "unrun", mandatory: true },
    ]);
    expect(p).toMatchObject({ done: 2, total: 4, complete: false });
    expect(p.open).toEqual([
      { label: "Performance", status: "unavailable" },
      { label: "Unnamed check", status: "unrun" },
    ]);
  });

  it("ignores optional checks", () => {
    const p = checklistProgress([
      { status: "passed", mandatory: true },
      { status: "failed", mandatory: false },
    ]);
    expect(p).toMatchObject({ done: 1, total: 1, complete: true });
  });
});

describe("checklist defaults", () => {
  it("QA covers bug fixes, frontend, backend and performance", () => {
    const all = DEFAULT_QA_CHECKS.join(" ").toLowerCase();
    for (const topic of ["bug fixes", "frontend", "backend", "performance"])
      expect(all).toContain(topic);
  });

  it("labels are unique", () => {
    expect(new Set(DEFAULT_QA_CHECKS).size).toBe(DEFAULT_QA_CHECKS.length);
    expect(new Set(DEFAULT_SEO_CHECKS).size).toBe(DEFAULT_SEO_CHECKS.length);
  });

  it("failures and exclusions need a note; passes do not", () => {
    expect([...NOTE_REQUIRED].sort()).toEqual(["excluded", "failed", "skipped", "unavailable"]);
    expect(NOTE_REQUIRED.has("passed")).toBe(false);
  });
});
