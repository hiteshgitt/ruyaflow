import { describe, expect, it } from "vitest";
import { canAssignSlot, isPageRoleSlot, stageSlot } from "./team";

describe("canAssignSlot", () => {
  it("lets team:assign fill every slot", () => {
    for (const s of ["designer", "developer", "qa", "seo"] as const)
      expect(canAssignSlot({ teamAssign: true, leadOf: [] }, s)).toBe(true);
  });
  it("limits a lead to their own discipline", () => {
    const devLead = { teamAssign: false, leadOf: ["developer"] as const };
    expect(canAssignSlot(devLead, "developer")).toBe(true);
    expect(canAssignSlot(devLead, "designer")).toBe(false);
    expect(canAssignSlot(devLead, "qa")).toBe(false);
  });
  it("gives a plain member nothing", () => {
    expect(canAssignSlot({ teamAssign: false, leadOf: [] }, "developer")).toBe(false);
  });
});

describe("stageSlot", () => {
  it("maps working stages to the discipline on duty", () => {
    expect(stageSlot("design")).toBe("designer");
    expect(stageSlot("development")).toBe("developer");
    expect(stageSlot("qa")).toBe("qa");
    expect(stageSlot("internal_review")).toBeNull();
    expect(stageSlot("done")).toBeNull();
  });
});

it("recognises slots", () => {
  expect(isPageRoleSlot("qa")).toBe(true);
  expect(isPageRoleSlot("business_analyst")).toBe(false);
});
