import { expect, test } from "@playwright/test";
import { expectAccessible } from "./helpers";

test("the sign-in page is accessible and keyboard reachable", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByLabel(/email/i)).toBeVisible();
  await expectAccessible(page, "/login");
});
