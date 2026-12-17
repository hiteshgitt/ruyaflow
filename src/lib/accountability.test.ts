import { describe, expect, it } from "vitest";
import { type AccPage, buildAccountability } from "./accountability";

const page = (over: Partial<AccPage>): AccPage => ({
  id: "p1",
  key: "PG-001",
  name: "Home",
  stage: "development",
  dueDate: null,
  ownerId: "pm",
  designerId: "des",
  developerId: "dev",
  qaId: "qa",
  seoId: null,
  nextSteps: [],
  ...over,
});
const members = [
  { userId: "pm", name: "Pam", role: "project_manager", isLead: false },
  { userId: "ba", name: "Bea", role: "business_analyst", isLead: false },
  { userId: "dev", name: "Dev", role: "developer", isLead: false },
  { userId: "qa", name: "Quinn", role: "qa", isLead: false },
  { userId: "des", name: "Dee", role: "designer", isLead: false },
  { userId: "cl", name: "Client", role: "client_reviewer", isLead: false },
];

describe("buildAccountability", () => {
  it("resolves each next step to the person holding that role on the page", () => {
    const a = buildAccountability({
      pages: [
        page({
          dueDate: "2026-12-01",
          nextSteps: [
            { code: "staging_link", label: "Add the staging link", role: "Developer" },
            { code: "design_approved", label: "Record approval", role: "BA" },
          ],
        }),
        page({
          id: "p2",
          key: "PG-002",
          name: "Pricing",
          seoId: null,
          nextSteps: [{ code: "seo_ready", label: "SEO sign-off", role: "SEO" }],
        }),
      ],
      members,
      bugs: [],
      tasks: [],
      working: [],
      today: "2026-12-17",
    });
    const dev = a.people.find((p) => p.userId === "dev");
    expect(dev?.items).toEqual([
      expect.objectContaining({
        kind: "step",
        pageKey: "PG-001",
        label: "Add the staging link",
        overdue: true,
      }),
    ]);
    expect(dev?.counts.overdue).toBe(1);
    expect(a.people.find((p) => p.userId === "ba")?.counts.steps).toBe(1);
    // Nobody holds SEO on PG-002: visible as unassigned, not dropped.
    expect(a.unassigned).toEqual([
      expect.objectContaining({ pageKey: "PG-002", role: "SEO", label: "SEO sign-off" }),
    ]);
    // Clients are never listed as accountable team members.
    expect(a.people.some((p) => p.userId === "cl")).toBe(false);
    // People with overdue work sort first (ties by name); the designer has none.
    expect(a.people.slice(0, 2).map((p) => p.userId)).toEqual(["ba", "dev"]);
  });

  it("sends open bugs to the assignee and fixed bugs back to the page's QA", () => {
    const a = buildAccountability({
      pages: [page({})],
      members,
      bugs: [
        {
          key: "BUG-1",
          title: "Crash",
          severity: "critical",
          status: "open",
          assigneeId: "dev",
          pageId: "p1",
        },
        {
          key: "BUG-2",
          title: "Typo",
          severity: "minor",
          status: "fixed",
          assigneeId: "dev",
          pageId: "p1",
        },
        {
          key: "BUG-3",
          title: "Nobody",
          severity: "major",
          status: "reopened",
          assigneeId: null,
          pageId: "p1",
        },
        {
          key: "BUG-4",
          title: "Done",
          severity: "major",
          status: "closed",
          assigneeId: "dev",
          pageId: "p1",
        },
      ],
      tasks: [{ title: "Build hero", assigneeId: "dev", pageId: "p1" }],
      working: [{ userId: "dev", pageId: "p1", item: "Build hero", state: "active" }],
      today: "2026-12-17",
    });
    const dev = a.people.find((p) => p.userId === "dev");
    expect(dev?.counts).toEqual({ steps: 0, bugs: 1, tasks: 1, overdue: 0, severeBugs: 1 });
    expect(dev?.workingOn).toEqual({ pageKey: "PG-001", item: "Build hero", state: "active" });
    expect(a.people.find((p) => p.userId === "qa")?.items[0]?.label).toBe("Retest BUG-2 Typo");
    expect(a.unassigned.map((u) => u.label)).toEqual(["BUG-3 Nobody"]);
  });

  it("falls back from PM to org admin, and lists people with nothing waiting", () => {
    const a = buildAccountability({
      pages: [
        page({
          nextSteps: [{ code: "internal_approved", label: "Internal sign-off", role: "PM" }],
        }),
      ],
      members: [
        { userId: "adm", name: "Ada", role: "org_admin", isLead: false },
        { userId: "des", name: "Dee", role: "designer", isLead: false },
      ],
      bugs: [],
      tasks: [],
      working: [],
      today: "2026-12-17",
    });
    expect(a.people.find((p) => p.userId === "adm")?.counts.steps).toBe(1);
    expect(a.people.find((p) => p.userId === "des")?.items).toEqual([]);
  });
});
