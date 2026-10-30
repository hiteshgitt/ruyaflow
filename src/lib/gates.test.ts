import { describe, expect, it } from "vitest";
import { evaluateGate, releaseReadiness, uncoveredCriteria, type GateEvidence } from "./gates";

const empty: GateEvidence = {
  designVersionId: null,
  designUrl: null,
  buildVersionId: null,
  buildUrl: null,
  designApprovals: [],
  qaApprovals: [],
  internalApprovals: [],
  qaChecks: [],
  seoOwner: "not_in_scope",
  seoChecks: [],
  seoApprovals: [],
  defects: [],
  blockers: [],
};
const codes = (to: Parameters<typeof evaluateGate>[0], e: GateEvidence) =>
  evaluateGate(to, e).map((c) => c.code);
const passed = (label: string) => ({ status: "passed" as const, mandatory: true, label });
const allPassed = [passed("Bug fixes"), passed("Performance")];
const approved = (versionId: string) => ({
  decision: "approved" as const,
  artifactVersionId: versionId,
  invalidatedAt: null,
  createdAt: new Date(),
});

describe("evaluateGate", () => {
  it("returns explained failing criteria, not a boolean", () => {
    expect(evaluateGate("development", empty)).toEqual([
      expect.objectContaining({ code: "figma_link" }),
      expect.objectContaining({ code: "design_approved", detail: "Not reviewed yet" }),
    ]);
  });

  it("design → development needs a Figma link and BA approval of that version", () => {
    const e = {
      ...empty,
      designVersionId: "d2",
      designUrl: "https://figma.com/x",
      designApprovals: [approved("d1")],
    };
    expect(evaluateGate("development", e)).toEqual([
      expect.objectContaining({
        code: "design_approved",
        detail: "Link changed since the last review",
      }),
    ]);
    expect(codes("development", { ...e, designApprovals: [approved("d2")] })).toEqual([]);
  });

  it("development → qa needs a staging link", () => {
    expect(codes("qa", empty)).toEqual(["staging_link"]);
    expect(
      codes("qa", { ...empty, buildVersionId: "b1", buildUrl: "https://staging.example.com" }),
    ).toEqual([]);
  });

  it("qa → internal review blocks on open major bugs and missing QA sign-off", () => {
    const e = {
      ...empty,
      buildVersionId: "b1",
      defects: [{ severity: "major" as const, status: "open" as const }],
    };
    expect(codes("internal_review", e)).toEqual([
      "no_blocking_defects",
      "qa_checklist_complete",
      "qa_signed_off",
    ]);
    // Minor bugs stay visible but don't block.
    const minor = {
      ...e,
      defects: [{ severity: "minor" as const, status: "open" as const }],
      qaChecks: allPassed,
      qaApprovals: [approved("b1")],
    };
    expect(codes("internal_review", minor)).toEqual([]);
  });

  it("qa → internal review needs every mandatory QA check passed or excluded", () => {
    const e = { ...empty, buildVersionId: "b1", qaApprovals: [approved("b1")] };
    expect(evaluateGate("internal_review", e)).toEqual([
      expect.objectContaining({ code: "qa_checklist_complete", detail: "No checks on this page" }),
    ]);
    const open = {
      ...e,
      qaChecks: [passed("Bug fixes"), { status: "unavailable" as const, mandatory: true }],
    };
    expect(evaluateGate("internal_review", open)).toEqual([
      expect.objectContaining({ code: "qa_checklist_complete", detail: "1 of 2 done" }),
    ]);
    const excluded = {
      ...e,
      qaChecks: [passed("Bug fixes"), { status: "excluded" as const, mandatory: true }],
    };
    expect(codes("internal_review", excluded)).toEqual([]);
    const optional = {
      ...e,
      qaChecks: [passed("Bug fixes"), { status: "failed" as const, mandatory: false }],
    };
    expect(codes("internal_review", optional)).toEqual([]);
  });

  it("done needs SEO details and SEO sign-off only when SEO is in scope", () => {
    const e = { ...empty, buildVersionId: "b1", internalApprovals: [approved("b1")] };
    expect(codes("done", e)).toEqual([]);
    const inScope = { ...e, seoOwner: "our_team" as const };
    expect(evaluateGate("done", inScope)).toEqual([
      expect.objectContaining({ code: "seo_ready", detail: "No checks on this page" }),
    ]);
    const filled = { ...inScope, seoChecks: [passed("Meta title")] };
    expect(evaluateGate("done", filled)).toEqual([
      expect.objectContaining({ code: "seo_ready", detail: "Sign-off: Not reviewed yet" }),
    ]);
    expect(evaluateGate("done", { ...filled, seoApprovals: [approved("b0")] })).toEqual([
      expect.objectContaining({
        code: "seo_ready",
        detail: "Sign-off: Link changed since the last review",
      }),
    ]);
    expect(codes("done", { ...filled, seoApprovals: [approved("b1")] })).toEqual([]);
  });

  it("internal review → done requires PM sign-off of the current build", () => {
    expect(
      codes("done", { ...empty, buildVersionId: "b2", internalApprovals: [approved("b1")] }),
    ).toEqual(["internal_approved"]);
    expect(
      codes("done", { ...empty, buildVersionId: "b1", internalApprovals: [approved("b1")] }),
    ).toEqual([]);
  });

  it("any open mandatory blocker fails every gate", () => {
    const e = { ...empty, blockers: [{ mandatory: true, resolvedAt: null }] };
    expect(codes("design", e)).toEqual(["no_mandatory_blockers"]);
  });
});

describe("uncoveredCriteria", () => {
  const failing = evaluateGate("development", empty);
  const now = new Date("2026-06-01");
  it("only approved, unexpired, in-scope exceptions cover a criterion", () => {
    const left = uncoveredCriteria(
      failing,
      "development",
      [
        {
          gate: "development",
          scope: ["figma_link"],
          status: "approved",
          expiresAt: new Date("2026-07-01"),
        },
        {
          gate: "development",
          scope: ["design_approved"],
          status: "approved",
          expiresAt: new Date("2026-05-01"),
        },
        { gate: "qa", scope: ["design_approved"], status: "approved", expiresAt: null },
      ],
      now,
    );
    expect(left.map((c) => c.code)).toEqual(["design_approved"]);
  });
});

describe("releaseReadiness", () => {
  it("is not_evaluated before QA", () => {
    expect(releaseReadiness("development", empty).state).toBe("not_evaluated");
  });
  it("mandatory blockers force blocked at any stage", () => {
    expect(
      releaseReadiness("design", { ...empty, blockers: [{ mandatory: true, resolvedAt: null }] })
        .state,
    ).toBe("blocked");
  });
  it("is ready when QA and PM signed off the current build with no blocking bugs", () => {
    const e: GateEvidence = {
      ...empty,
      buildVersionId: "b1",
      qaChecks: allPassed,
      qaApprovals: [approved("b1")],
      internalApprovals: [approved("b1")],
    };
    expect(releaseReadiness("internal_review", e)).toMatchObject({ state: "ready", failing: [] });
  });
});
