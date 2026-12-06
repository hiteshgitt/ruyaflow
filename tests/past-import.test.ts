import { and, eq, inArray } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { importedTime, page, project, workItemSession } from "@/server/db/schema";
import { ValidationError } from "@/server/services/errors";
import {
  importPastProjects,
  listImportedTime,
  listImportedTimeRows,
} from "@/server/services/past-import";
import { exportProjectTime } from "@/server/services/time-export";
import { makeOrg, makeProject, makeUser } from "./fixtures";

let orgId: string;
let pm: Ctx;
let dev: Ctx;
let devEmail: string;

beforeAll(async () => {
  orgId = await makeOrg("past-import");
  pm = await makeUser(orgId, "project_manager");
  dev = await makeUser(orgId, "developer");
  const u = await db.query.user.findFirst({ where: (x, { eq: e }) => e(x.id, dev.userId) });
  devEmail = u?.email ?? "";
});

const rows = () => [
  {
    project: "Old Shop",
    client: "Shop Co",
    status: "Completed",
    projectStart: "01/02/2025",
    projectFinish: "30/04/2025",
    page: "Home",
    url: "https://shop.example/",
    developer: devEmail,
    devHours: "12.5",
    designer: "someone@elsewhere.com",
    designHours: "4",
  },
  { project: "old shop", page: "Contact", devHours: "2h", developer: devEmail },
];

describe("importing past projects", () => {
  it("previews without writing, then imports as history", async () => {
    const preview = await importPastProjects(pm, rows(), "csv", { dryRun: true });
    expect(preview.projects).toHaveLength(1);
    expect(preview.pages).toBe(2);
    expect(preview.minutes).toBe(12.5 * 60 + 4 * 60 + 120);
    expect(preview.unmatchedPeople).toEqual(["someone@elsewhere.com"]);
    expect(
      await db.query.project.findFirst({
        where: and(eq(project.organizationId, orgId), eq(project.name, "Old Shop")),
      }),
    ).toBeUndefined();

    await importPastProjects(pm, rows(), "csv", { dryRun: false });
    const p = await db.query.project.findFirst({
      where: and(eq(project.organizationId, orgId), eq(project.name, "Old Shop")),
    });
    expect(p?.status).toBe("completed");
    expect(p?.importSource).toBe("csv");
    expect(p?.finishedOn).toBe("2025-04-30");
    const pages = await db.query.page.findMany({ where: eq(page.projectId, p?.id ?? "") });
    expect(pages.map((x) => [x.key, x.name, x.stage])).toEqual([
      ["PG-001", "Home", "done"],
      ["PG-002", "Contact", "done"],
    ]);
    expect(pages.every((x) => x.importedAt instanceof Date)).toBe(true);
    expect(pages[0]?.developerId).toBe(dev.userId);
    expect(pages[0]?.designerId).toBeNull();

    // Imported hours are listed apart and never become clocked timer time.
    const imported = await listImportedTime(pm, p?.id ?? "");
    expect(imported.reduce((n, r) => n + r.minutes, 0)).toBe(12.5 * 60 + 4 * 60 + 120);
    expect(imported.find((r) => r.role === "designer")?.person).toBe("someone@elsewhere.com");
    const sessions = await db.query.workItemSession.findMany({
      where: inArray(
        workItemSession.pageId,
        pages.map((x) => x.id),
      ),
    });
    expect(sessions).toEqual([]);
  });

  it("includes imported hours in exports, filtered by the record's dates", async () => {
    const p = await db.query.project.findFirst({
      where: and(eq(project.organizationId, orgId), eq(project.name, "Old Shop")),
    });
    const id = p?.id ?? "";
    const csv = await exportProjectTime(pm, id, { view: "pages", from: null, to: null });
    expect(csv).toContain("Imported from past records (min)");
    expect(csv).toContain("Old Shop,PG-001,Home,done,");
    // Home has dates (Feb–Apr 2025 project, no page dates → none); Contact neither: all-time only.
    const all = await listImportedTimeRows(pm, [id]);
    expect(all.length).toBe(3);
    const ranged = await listImportedTimeRows(pm, [id], {
      from: new Date("2025-01-01T00:00:00+05:30"),
      to: new Date("2025-12-31T00:00:00+05:30"),
    });
    expect(ranged).toEqual([]);

    await importPastProjects(
      pm,
      [{ project: "Dated Site", page: "Home", pageFinish: "15/06/2025", qaHours: "1.5" }],
      "csv",
      { dryRun: false },
    );
    const dated = await db.query.project.findFirst({
      where: and(eq(project.organizationId, orgId), eq(project.name, "Dated Site")),
    });
    const june = await listImportedTimeRows(pm, [dated?.id ?? ""], {
      from: new Date("2025-06-15T00:00:00+05:30"),
      to: new Date("2025-06-16T00:00:00+05:30"),
    });
    expect(june.map((r) => [r.pageName, r.minutes, r.finishedOn])).toEqual([
      ["Home", 90, "2025-06-15"],
    ]);
    const july = await listImportedTimeRows(pm, [dated?.id ?? ""], {
      from: new Date("2025-07-01T00:00:00+05:30"),
    });
    expect(july).toEqual([]);
  });

  it("adds new pages to a project with the same name and skips pages already there", async () => {
    const again = await importPastProjects(
      pm,
      [...rows(), { project: "OLD SHOP", page: "Blog" }],
      "json",
      { dryRun: false },
    );
    expect(again.projects[0]?.existing).toBe(true);
    expect(again.projects[0]?.newPages).toBe(1);
    expect(again.projects[0]?.skippedPages).toEqual(["Home", "Contact"]);
  });

  it("refuses rows it can't read, and people who can't manage projects", async () => {
    const bad = [{ project: "X", page: "Home", devHours: "lots", projectFinish: "31/02/2025" }];
    const preview = await importPastProjects(pm, bad, "csv", { dryRun: true });
    expect(preview.problems.map((p) => p.row)).toEqual([2, 2]);
    await expect(importPastProjects(pm, bad, "csv", { dryRun: false })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(importPastProjects(dev, rows(), "csv", { dryRun: true })).rejects.toThrow();
  });

  it("never matches, reads or adds to another org's projects", async () => {
    const other = await makeOrg("past-import-other");
    const intruder = await makeUser(other, "org_admin");
    const theirs = await makeProject(orgId, {});
    const preview = await importPastProjects(
      intruder,
      [{ project: "Old Shop", page: "Home", developer: devEmail }],
      "csv",
      { dryRun: true },
    );
    expect(preview.projects[0]?.existing).toBe(false);
    expect(preview.unmatchedPeople).toEqual([devEmail]);
    expect(await listImportedTime(intruder, theirs.id)).toEqual([]);
    const mine = await db.query.importedTime.findMany({
      where: eq(importedTime.organizationId, other),
    });
    expect(mine).toEqual([]);
  });
});
