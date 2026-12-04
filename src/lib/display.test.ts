import { describe, expect, it } from "vitest";
import {
  lowerLabel,
  approvalChip,
  designChip,
  implementationChip,
  humanize,
  initials,
  qaChip,
  relativeTime,
  releaseChip,
  testChip,
  verificationChip,
} from "./display";
import type { Criterion } from "./gates";

const src = { source: "test", evaluatedAt: new Date("2026-10-01T00:00:00Z") };

describe("verificationChip", () => {
  it("says no checks are defined instead of looking complete", () => {
    expect(
      verificationChip({ ...src, withResult: 0, required: 0, excluded: 0, unavailable: 0 }),
    ).toEqual({
      tone: "unknown",
      label: "No checks defined",
    });
  });
  it("distinguishes not run, partial and covered", () => {
    const base = { ...src, required: 4, excluded: 0, unavailable: 0 };
    expect(verificationChip({ ...base, withResult: 0 }).label).toBe("Not run");
    expect(verificationChip({ ...base, withResult: 2 }).tone).toBe("progress");
    expect(verificationChip({ ...base, withResult: 4 }).tone).toBe("positive");
  });
});

describe("testChip", () => {
  const zero = { ...src, passed: 0, failed: 0, skipped: 0, unrun: 0, unavailable: 0 };
  it("failures win over everything", () => {
    expect(testChip({ ...zero, passed: 9, failed: 1, unavailable: 2 })).toEqual({
      tone: "negative",
      label: "1 failed",
    });
  });
  it("keeps unavailable distinct from failed", () => {
    expect(testChip({ ...zero, passed: 3, unavailable: 2 })).toEqual({
      tone: "unknown",
      label: "2 unavailable",
    });
  });
  it("never reports all passed while tests are skipped or unrun", () => {
    expect(testChip({ ...zero, passed: 3, skipped: 1, unrun: 1 })).toEqual({
      tone: "unknown",
      label: "2 not run",
    });
  });
  it("reports no tests when nothing exists", () => {
    expect(testChip(zero).label).toBe("No tests");
  });
});

describe("qaChip", () => {
  const open = { critical: 1, major: 2, minor: 3, trivial: 0 };
  it("counts blocking severities", () => {
    expect(qaChip({ ...src, open, awaitingRetest: 0, state: "blocking_defects" }).label).toBe(
      "3 blocking",
    );
  });
  it("treats not tested as unknown, not clear", () => {
    expect(qaChip({ ...src, open, awaitingRetest: 0, state: "not_tested" }).tone).toBe("unknown");
  });
});

describe("approvalChip", () => {
  it("flags stale approvals for attention", () => {
    expect(approvalChip({ ...src, state: "stale", versionId: "v1" }).tone).toBe("attention");
  });
});

describe("releaseChip", () => {
  it("shows the number of failing criteria when blocked", () => {
    const failing: Criterion[] = [
      { code: "no_blocking_defects", label: "a" },
      { code: "no_mandatory_blockers", label: "b" },
    ];
    expect(
      releaseChip({ state: "blocked", failing, evaluatedAt: new Date(), source: "gate" }).label,
    ).toBe("Blocked · 2");
  });
});

describe("formatting helpers", () => {
  it("initials", () => {
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("  cher ")).toBe("C");
    expect(initials("")).toBe("?");
  });
  it("relativeTime", () => {
    const now = new Date("2026-10-28T12:00:00Z");
    expect(relativeTime(new Date("2026-10-28T10:00:00Z"), now)).toBe("2 hours ago");
    expect(relativeTime(now, now)).toBe("just now");
  });
  it("humanize", () => {
    expect(humanize("changes_requested")).toBe("Changes requested");
    expect(humanize("gate.transition")).toBe("Gate transition");
  });
});

describe("designChip", () => {
  it("follows the Figma link and BA decision while in design", () => {
    expect(designChip("design", false, "pending").label).toBe("Not started · no Figma link yet");
    expect(designChip("design", true, "pending")).toEqual({
      tone: "attention",
      label: "Waiting for BA review",
    });
    expect(designChip("design", true, "changes_requested").tone).toBe("negative");
    expect(designChip("design", true, "approved").label).toBe("Approved · ready for development");
  });

  it("never says not started once the page has moved past design", () => {
    expect(designChip("development", true, "approved")).toEqual({
      tone: "positive",
      label: "Done · approved by BA",
    });
    expect(designChip("qa", true, "stale").tone).toBe("attention");
    expect(designChip("development", true, "pending").label).toBe(
      "Moved on without a current BA approval",
    );
  });
});

describe("implementationChip", () => {
  const src = { source: "work items", evaluatedAt: new Date() };
  it("shows done/total, never a bare percentage", () => {
    expect(implementationChip({ ...src, done: 3, total: 5, excluded: 0 })).toEqual({
      tone: "progress",
      label: "3/5 tasks done",
    });
  });
  it("says unknown when no tasks are listed", () => {
    expect(implementationChip({ ...src, done: 0, total: 0, excluded: 0 }).tone).toBe("unknown");
  });
  it("lists excluded tasks separately", () => {
    expect(implementationChip({ ...src, done: 2, total: 2, excluded: 1 })).toEqual({
      tone: "positive",
      label: "All 2 tasks done · 1 excluded",
    });
  });
});

describe("lowerLabel", () => {
  it("keeps acronyms and lowers ordinary words", () => {
    expect(lowerLabel("QA testing")).toBe("QA testing");
    expect(lowerLabel("QA")).toBe("QA");
    expect(lowerLabel("SEO lead")).toBe("SEO lead");
    expect(lowerLabel("Developer")).toBe("developer");
    expect(lowerLabel("Internal review")).toBe("internal review");
  });
});
