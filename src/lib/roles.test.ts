import { describe, expect, it } from "vitest";
import { can } from "@/server/auth/permissions";
import { ROLES } from "@/server/db/schema/enums";
import { ROLE_OPTIONS, roleOption } from "./roles";

describe("role options", () => {
  it("describes every role with at least one capability", () => {
    for (const role of ROLES) expect(roleOption(role)?.can.length).toBeGreaterThan(0);
  });

  // The plain-language lists promise these; the real grants must back them up.
  it("matches the key grants it advertises", () => {
    expect(can({ role: "qa" }, "defect:triage")).toBe(true);
    expect(can({ role: "qa" }, "approval:qa")).toBe(true);
    expect(can({ role: "developer" }, "artifact:build")).toBe(true);
    expect(can({ role: "developer" }, "defect:write")).toBe(true);
    expect(can({ role: "designer" }, "artifact:design")).toBe(true);
    expect(can({ role: "business_analyst" }, "approval:design")).toBe(true);
    expect(can({ role: "business_analyst" }, "page:add")).toBe(true);
    expect(can({ role: "business_analyst" }, "document:write")).toBe(true);
    expect(can({ role: "business_analyst" }, "team:assign")).toBe(true);
    expect(can({ role: "project_manager" }, "approval:internal")).toBe(true);
    expect(can({ role: "project_manager" }, "exception:approve")).toBe(true);
    expect(can({ role: "org_admin" }, "member:manage")).toBe(true);
    expect(can({ role: "seo" }, "checklist:seo")).toBe(true);
    expect(can({ role: "seo" }, "approval:seo")).toBe(true);
    expect(can({ role: "project_manager" }, "checklist:seo")).toBe(true);
  });

  it("does not promise what a role cannot do", () => {
    expect(can({ role: "developer" }, "defect:triage")).toBe(false);
    expect(can({ role: "business_analyst" }, "approval:qa")).toBe(false);
    expect(can({ role: "developer" }, "team:assign")).toBe(false);
    expect(can({ role: "client_reviewer" }, "defect:write")).toBe(false);
    expect(can({ role: "seo" }, "approval:qa")).toBe(false);
    expect(can({ role: "qa" }, "approval:seo")).toBe(false);
    expect(ROLE_OPTIONS.find((r) => r.value === "viewer")?.can).toHaveLength(1);
  });
});
