import { describe, expect, it } from "vitest";
import { briefPrompt, validateBrief } from "./ai-brief";

const ids = new Set(["BUG-001", "gate:qa_signed_off", "auto:img_alt"]);

describe("validateBrief", () => {
  it("keeps cited points, strips unknown citations and drops uncited points", () => {
    const b = validateBrief(
      {
        headline: "  Blocked by a critical bug. ",
        risks: [
          { text: "Critical bug open", evidence: ["BUG-001", "BUG-999"] },
          { text: "Made-up risk", evidence: ["BUG-999"] },
          { text: "No evidence at all", evidence: [] },
        ],
        next_actions: [
          { text: "Fix the bug", owner: "Developer", evidence: ["BUG-001", "BUG-001"] },
          { text: "Sign off", owner: "QA", evidence: [" gate:qa_signed_off "] },
        ],
        unknowns: ["No client feedback yet", "  "],
      },
      ids,
    );
    expect(b.headline).toBe("Blocked by a critical bug.");
    expect(b.risks).toEqual([{ text: "Critical bug open", evidence: ["BUG-001"] }]);
    expect(b.nextActions).toEqual([
      { text: "Fix the bug", owner: "Developer", evidence: ["BUG-001"] },
      { text: "Sign off", owner: "QA", evidence: ["gate:qa_signed_off"] },
    ]);
    expect(b.unknowns).toEqual(["No client feedback yet"]);
    expect(b.droppedUncited).toBe(2);
  });

  it("caps long text and the number of points", () => {
    const many = Array.from({ length: 20 }, () => ({
      text: "x".repeat(1000),
      evidence: ["auto:img_alt"],
    }));
    const b = validateBrief({ headline: "", risks: many, next_actions: [], unknowns: [] }, ids);
    expect(b.risks).toHaveLength(8);
    expect(b.risks[0]?.text.length).toBe(400);
    expect(b.headline).toBe("No summary");
  });
});

describe("briefPrompt", () => {
  it("puts each evidence item on one line with its ID", () => {
    const p = briefPrompt({ key: "PG-001", name: "Home", stage: "qa" }, [
      { id: "BUG-001", kind: "bug", text: "Critical, open:\nhero overlaps\n\nnav" },
    ]);
    expect(p).toContain('Page PG-001 "Home", currently in stage: qa.');
    expect(p).toContain("[BUG-001] Critical, open: hero overlaps nav\n</evidence>");
  });
});
