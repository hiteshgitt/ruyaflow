import { describe, expect, it } from "vitest";
import { canMoveDefect, defectNeedsReason, defectTransitionCaps, formatDefectKey } from "./defects";

describe("defect lifecycle", () => {
  it("only QA's triage moves a fixed bug to closed", () => {
    expect(canMoveDefect("fixed", "closed")).toBe(true);
    expect(defectTransitionCaps("closed", "minor")).toEqual(["defect:triage"]);
  });

  it("never jumps straight from open to closed", () => {
    expect(canMoveDefect("open", "closed")).toBe(false);
    expect(canMoveDefect("closed", "fixed")).toBe(false);
    expect(canMoveDefect("closed", "reopened")).toBe(true);
  });

  it("waiving a critical or major bug needs a PM", () => {
    expect(defectTransitionCaps("wont_fix", "critical")).toContain("exception:approve");
    expect(defectTransitionCaps("wont_fix", "major")).toContain("exception:approve");
    expect(defectTransitionCaps("wont_fix", "minor")).not.toContain("exception:approve");
  });

  it("reopen and won't fix need a reason", () => {
    expect(defectNeedsReason("reopened")).toBe(true);
    expect(defectNeedsReason("wont_fix")).toBe(true);
    expect(defectNeedsReason("fixed")).toBe(false);
  });

  it("formats keys", () => {
    expect(formatDefectKey(7)).toBe("BUG-007");
    expect(formatDefectKey(1234)).toBe("BUG-1234");
  });
});
