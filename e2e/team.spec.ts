import { expect, test } from "@playwright/test";
import { STATE, demoProjectId, expectAccessible } from "./helpers";

test.use({ storageState: STATE("pm") });

test.describe("PM workspace", () => {
  let projectId: string;
  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage({ storageState: STATE("pm") });
    projectId = await demoProjectId(page);
    await page.close();
  });

  const pages: [string, (id: string) => string, RegExp][] = [
    ["projects", () => "/projects", /backed by evidence/i],
    ["page register", (id) => `/projects/${id}`, /./],
    ["status report", (id) => `/projects/${id}/status-report`, /weekly status report/i],
    ["budget", (id) => `/projects/${id}/budget`, /budget/i],
    ["who owes what", (id) => `/projects/${id}/accountability`, /who owes what/i],
    ["delivery insights", () => "/reports/delivery", /./],
  ];

  for (const [name, url, heading] of pages) {
    test(`${name} loads and passes axe`, async ({ page }) => {
      await page.goto(url(projectId));
      await expect(page.getByRole("heading", { level: 1 }).first()).toHaveText(heading);
      await expectAccessible(page, name);
    });
  }
});
