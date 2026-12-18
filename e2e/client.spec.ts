import { crc32, deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { STATE, demoProjectId, expectAccessible } from "./helpers";

test.use({ storageState: STATE("client") });

/** A small PNG, generated on the fly so the repo holds no binary fixture. */
function png(): Buffer {
  const w = 400;
  const h = 260;
  const raw = Buffer.alloc((w * 3 + 1) * h, 0xee);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("the client's review inbox passes axe", async ({ page }) => {
  await page.goto("/review");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectAccessible(page, "/review");
});

test("the client can't open team-only pages", async ({ page }) => {
  const id = await demoProjectId(page).catch(() => null);
  test.skip(!id, "client sees no project");
  await page.goto(`/projects/${id}/budget`);
  await expect(page.getByText(/could not be found|not found/i).first()).toBeVisible();
});

test("the client pins feedback to a screenshot", async ({ page }) => {
  await page.goto("/review");
  const open = page.locator('a[href^="/review/"]:not([href^="/review/reports"])').first();
  test.skip((await open.count()) === 0, "no review shared with the demo client");
  await open.click();
  await expect(page.getByRole("heading", { level: 2, name: "Feedback" })).toBeVisible();

  const board = page.locator("section", {
    has: page.getByRole("heading", { name: "Point at it" }),
  });
  test.skip((await board.count()) === 0, "this review is closed");
  // Reuse a screenshot when there is one: a review holds at most 20.
  if ((await board.getByRole("img").count()) === 0) {
    await board.getByRole("button", { name: "Add a screenshot" }).click();
    await board.getByLabel(/screenshot of the page/i).setInputFiles({
      name: "e2e.png",
      mimeType: "image/png",
      buffer: png(),
    });
    await board.getByLabel(/what does it show/i).fill("E2E desktop");
    await board.getByRole("button", { name: "Upload" }).click();
    await expect(board.getByRole("img")).toBeVisible();
  }

  const before = await board.locator('a[aria-label^="Pin "]').count();
  // Earlier runs leave pins behind: click a spot where nothing sits on top of the image.
  const overlay = board.getByRole("button", { name: "Place a pin on the screenshot" });
  const spot = await overlay.evaluate((el) => {
    const r = el.getBoundingClientRect();
    for (let y = 0.15; y < 0.9; y += 0.1)
      for (let x = 0.1; x < 0.95; x += 0.07) {
        const px = { x: Math.round(r.width * x), y: Math.round(r.height * y) };
        if (document.elementFromPoint(r.left + px.x, r.top + px.y) === el) return px;
      }
    return null;
  });
  if (!spot) throw new Error("no free spot left on the screenshot");
  await overlay.click({ position: spot });
  const draft = board.getByRole("button", { name: /^New pin/ });
  await expect(draft).toBeFocused();
  await page.keyboard.press("ArrowRight");
  const note = `E2E pin ${Date.now()}`;
  await board.getByLabel("What should change here?").fill(note);
  await board.getByRole("button", { name: "Send" }).click();
  await expect(board.locator('a[aria-label^="Pin "]')).toHaveCount(before + 1);
  await expect(
    page.locator("li", { hasText: note }).getByText(/^Pin \d+ on a screenshot/),
  ).toBeVisible();
  await expectAccessible(page, "client review with pins");
});
