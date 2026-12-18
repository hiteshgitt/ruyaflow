import { readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type Page, expect } from "@playwright/test";

export const STATE = (role: string) => path.join(__dirname, ".auth", `${role}.json`);

/** The demo password, read from the seed so it lives in one place. */
export function seedPassword(): string {
  const seed = readFileSync(path.join(__dirname, "..", "src/server/db/seed.ts"), "utf8");
  const m = seed.match(/const PASSWORD = "([^"]+)"/);
  if (!m?.[1]) throw new Error("PASSWORD not found in src/server/db/seed.ts");
  return m[1];
}

/** WCAG 2.2 AA via axe. Fails the test with a readable list of violations. */
export async function expectAccessible(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const summary = violations.map(
    (v) =>
      `${v.impact ?? "?"} ${v.id}: ${v.help}\n    ${v.nodes
        .slice(0, 3)
        .map((n) => n.target.join(" "))
        .join("\n    ")}`,
  );
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

/** The demo project's id, from its link on the projects list. */
export async function demoProjectId(page: Page): Promise<string> {
  await page.goto("/projects");
  // Project ids are UUIDs; skip links such as /projects/import.
  const hrefs = await page
    .locator('main a[href^="/projects/"]')
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  const id = hrefs
    .map((h) => h.split("/")[2] ?? "")
    .find((s) => /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(s));
  if (!id) throw new Error("No project on /projects — is the demo seed loaded?");
  return id;
}
