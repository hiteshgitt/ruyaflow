import { describe, expect, it } from "vitest";
import {
  approvalStatus,
  implementationProgress,
  qaStatus,
  testResult,
  verificationCoverage,
} from "./readiness";

const t = (iso: string) => new Date(iso);

describe("implementationProgress", () => {
  it("removes excluded items from the denominator and reports them", () => {
    const r = implementationProgress([
      { done: true, excluded: false },
      { done: false, excluded: false },
      { done: true, excluded: true },
    ]);
    expect(r).toMatchObject({ done: 1, total: 2, excluded: 1, source: "work items" });
  });
});

describe("verificationCoverage", () => {
  it("counts only passed/failed as having a result", () => {
    const r = verificationCoverage([
      { status: "passed", mandatory: true },
      { status: "failed", mandatory: true },
      { status: "unrun", mandatory: true },
      { status: "unavailable", mandatory: true },
      { status: "skipped", mandatory: true },
      { status: "excluded", mandatory: true },
      { status: "passed", mandatory: false },
    ]);
    expect(r).toMatchObject({ withResult: 2, required: 5, excluded: 1, unavailable: 1 });
  });
});

describe("testResult", () => {
  it("keeps unavailable distinct from failed", () => {
    const r = testResult([
      { status: "unavailable", mandatory: true },
      { status: "failed", mandatory: true },
    ]);
    expect(r).toMatchObject({ failed: 1, unavailable: 1, passed: 0 });
  });
});

describe("qaStatus", () => {
  it("is not_tested without checks rather than clear", () => {
    expect(qaStatus([], false).state).toBe("not_tested");
    expect(qaStatus([], true).state).toBe("clear");
  });
  it("flags open critical/major as blocking and tracks retest", () => {
    const r = qaStatus(
      [
        { severity: "major", status: "retest" },
        { severity: "minor", status: "open" },
        { severity: "critical", status: "closed" },
      ],
      true,
    );
    expect(r.state).toBe("blocking_defects");
    expect(r.open).toEqual({ critical: 0, major: 1, minor: 1, trivial: 0 });
    expect(r.awaitingRetest).toBe(1);
  });
});

describe("approvalStatus", () => {
  const a = (decision: "approved" | "rejected", v: string, at: string, invalidated = false) => ({
    decision,
    artifactVersionId: v,
    createdAt: t(at),
    invalidatedAt: invalidated ? t(at) : null,
  });

  it("is pending with no approvals", () => {
    expect(approvalStatus([], "v1").state).toBe("pending");
  });
  it("uses the latest valid decision for the current version", () => {
    expect(
      approvalStatus([a("rejected", "v1", "2026-01-01"), a("approved", "v1", "2026-01-02")], "v1")
        .state,
    ).toBe("approved");
  });
  it("is stale when the approval is for an older version", () => {
    expect(approvalStatus([a("approved", "v1", "2026-01-01")], "v2").state).toBe("stale");
  });
  it("ignores invalidated approvals", () => {
    expect(approvalStatus([a("approved", "v2", "2026-01-01", true)], "v2").state).toBe("stale");
  });
});
