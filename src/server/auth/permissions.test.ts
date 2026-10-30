import { describe, expect, it } from "vitest";
import { can } from "./permissions";

describe("can", () => {
  it("only PMs and admins approve exceptions", () => {
    expect(can({ role: "project_manager" }, "exception:approve")).toBe(true);
    expect(can({ role: "org_admin" }, "exception:approve")).toBe(true);
    expect(can({ role: "designer" }, "exception:approve")).toBe(false);
    expect(can({ role: "qa" }, "exception:approve")).toBe(false);
  });
  it("client reviewers never get internal comments", () => {
    expect(can({ role: "client_reviewer" }, "comment:internal")).toBe(false);
    expect(can({ role: "client_reviewer" }, "approval:client")).toBe(true);
  });
  it("business analysts approve designs and move pages but never approve exceptions or sign off QA", () => {
    expect(can({ role: "business_analyst" }, "page:edit")).toBe(true);
    expect(can({ role: "business_analyst" }, "page:transition")).toBe(true);
    expect(can({ role: "business_analyst" }, "approval:design")).toBe(true);
    expect(can({ role: "business_analyst" }, "exception:request")).toBe(true);
    expect(can({ role: "business_analyst" }, "exception:approve")).toBe(false);
    expect(can({ role: "business_analyst" }, "approval:qa")).toBe(false);
    expect(can({ role: "business_analyst" }, "approval:client")).toBe(false);
  });
  it("designers add the Figma link, developers add the staging link", () => {
    expect(can({ role: "designer" }, "artifact:design")).toBe(true);
    expect(can({ role: "designer" }, "artifact:build")).toBe(false);
    expect(can({ role: "developer" }, "artifact:build")).toBe(true);
    expect(can({ role: "developer" }, "artifact:design")).toBe(false);
  });
  it("only PMs and admins give the internal sign-off", () => {
    expect(can({ role: "project_manager" }, "approval:internal")).toBe(true);
    expect(can({ role: "qa" }, "approval:internal")).toBe(false);
    expect(can({ role: "business_analyst" }, "approval:internal")).toBe(false);
  });
  it("viewers are read-only", () => {
    expect(can({ role: "viewer" }, "page:edit")).toBe(false);
    expect(can({ role: "viewer" }, "project:read")).toBe(true);
  });
});
