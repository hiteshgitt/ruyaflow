import { describe, expect, it } from "vitest";
import type { GateEvidence } from "./gates";
import { decisionTiming, myNextSteps, nextSteps } from "./workflow";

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
const approved = (versionId: string) => ({
  decision: "approved" as const,
  artifactVersionId: versionId,
  invalidatedAt: null,
  createdAt: new Date(),
});
const roles = (s: ReturnType<typeof nextSteps>) => s.map((x) => `${x.role}: ${x.code}`);

describe("nextSteps", () => {
  it("design needs the designer's link, then BA approval", () => {
    expect(roles(nextSteps("design", empty))).toEqual([
      "Designer: figma_link",
      "BA: design_approved",
    ]);
    const linked = { ...empty, designVersionId: "d1", designUrl: "https://figma.com/x" };
    expect(roles(nextSteps("design", linked))).toEqual(["BA: design_approved"]);
  });

  it("offers moving forward once nothing is missing", () => {
    const ready = {
      ...empty,
      designVersionId: "d1",
      designUrl: "https://figma.com/x",
      designApprovals: [approved("d1")],
    };
    expect(roles(nextSteps("design", ready))).toEqual(["Owner: move"]);
  });

  it("development asks the developer for the staging link", () => {
    expect(roles(nextSteps("development", empty))).toEqual(["Developer: staging_link"]);
  });

  it("qa lists blocking bugs before QA sign-off", () => {
    const e = {
      ...empty,
      buildVersionId: "b1",
      defects: [{ severity: "critical" as const, status: "open" as const }],
    };
    expect(roles(nextSteps("qa", e))).toEqual([
      "Developer: no_blocking_defects",
      "QA: qa_checklist_complete",
      "QA: qa_signed_off",
    ]);
  });

  it("SEO steps go to our SEO team, or to the PM when the client's team does SEO", () => {
    const review = { ...empty, buildVersionId: "b1", seoOwner: "our_team" as const };
    const ours = nextSteps("internal_review", review);
    expect(roles(ours)).toEqual(["PM: internal_approved", "SEO: seo_ready"]);
    expect(roles(myNextSteps(ours, "seo", false))).toEqual(["SEO: seo_ready"]);
    const theirs = nextSteps("internal_review", { ...review, seoOwner: "client_team" });
    expect(theirs).toContainEqual(
      expect.objectContaining({ role: "PM", label: "Get SEO details from the client's team" }),
    );
  });

  it("internal review needs the PM; done needs nothing", () => {
    expect(roles(nextSteps("internal_review", { ...empty, buildVersionId: "b1" }))).toEqual([
      "PM: internal_approved",
    ]);
    expect(nextSteps("done", empty)).toEqual([]);
  });
});

describe("myNextSteps", () => {
  const qa = nextSteps("qa", {
    ...empty,
    buildVersionId: "b1",
    defects: [{ severity: "major", status: "open" }],
  });

  it("gives each role only its own steps", () => {
    expect(roles(myNextSteps(qa, "developer", false))).toEqual(["Developer: no_blocking_defects"]);
    expect(roles(myNextSteps(qa, "qa", false))).toEqual([
      "QA: qa_checklist_complete",
      "QA: qa_signed_off",
    ]);
    expect(myNextSteps(qa, "designer", false)).toEqual([]);
    expect(roles(myNextSteps(nextSteps("design", empty), "business_analyst", false))).toEqual([
      "BA: design_approved",
    ]);
  });

  it("treats admins as PMs and gives owners the move step", () => {
    const review = nextSteps("internal_review", { ...empty, buildVersionId: "b1" });
    expect(roles(myNextSteps(review, "org_admin", false))).toEqual(["PM: internal_approved"]);
    const ready = [{ code: "move" as const, label: "Move to the next stage", role: "Owner" }];
    expect(myNextSteps(ready, "developer", false)).toEqual([]);
    expect(roles(myNextSteps(ready, "developer", true))).toEqual(["Owner: move"]);
  });

  it("gives clients and viewers nothing", () => {
    expect(myNextSteps(qa, "client_reviewer", true).filter((s) => s.role !== "Owner")).toEqual([]);
    expect(myNextSteps(qa, "viewer", false)).toEqual([]);
  });
});

describe("decisionTiming", () => {
  it("opens each sign-off only at its own stage", () => {
    expect(decisionTiming("design", "design")).toBe("open");
    expect(decisionTiming("qa", "design")).toBe("upcoming");
    expect(decisionTiming("internal", "qa")).toBe("upcoming");
    expect(decisionTiming("qa", "qa")).toBe("open");
    expect(decisionTiming("internal", "internal_review")).toBe("open");
  });

  it("treats earlier sign-offs as past, so they show as recorded", () => {
    expect(decisionTiming("design", "development")).toBe("past");
    expect(decisionTiming("qa", "internal_review")).toBe("past");
    expect(decisionTiming("internal", "done")).toBe("past");
  });

  it("lets SEO sign off alongside QA or in internal review", () => {
    expect(decisionTiming("seo", "development")).toBe("upcoming");
    expect(decisionTiming("seo", "qa")).toBe("open");
    expect(decisionTiming("seo", "internal_review")).toBe("open");
    expect(decisionTiming("seo", "done")).toBe("past");
  });
});
