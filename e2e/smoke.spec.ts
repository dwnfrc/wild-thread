import { expect, test } from "@playwright/test";
import { expectFavicons } from "./icons";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;
test.use({ locale: "ja-JP" });

test("サーバーの /healthz が ok を返す", async ({ request }) => {
  const res = await request.get(`${admin}/healthz`);
  expect(res.ok()).toBe(true);
  expect(await res.json()).toEqual({ ok: true });
});

test("管理画面の SPA が開き、未ログインならログインに送る", async ({ page }) => {
  await page.goto(`${admin}/`);
  await expect(page).toHaveURL(new RegExp(`${admin}/(login|comments|setup)`));
  await expect(page.locator(".wt-auth, .wt-admin").first()).toBeAttached();
});

test("管理画面のタブに、印の favicon を出す（4.4）", async ({ page }) => {
  await page.goto(`${admin}/login`);
  await expectFavicons(page);
});

test("架空の対象ページが開き、overlay.js を組み込んでいる", async ({ page }) => {
  await page.goto(`${hostSite}/pricing`);
  await expect(page.getByRole("link", { name: "申し込みはこちら" })).toBeVisible();
  await expect(page.locator('script[src$="/overlay.js"]')).toHaveCount(1);
});

test("?embed=0 のときは overlay.js を組み込まない", async ({ page }) => {
  await page.goto(`${hostSite}/?embed=0`);
  await expect(page.getByRole("heading", { name: "チームのメモを、ひとつに" })).toBeVisible();
  await expect(page.locator('script[src$="/overlay.js"]')).toHaveCount(0);
});

test("?embed=npm のときは、npm パッケージの init で同じ画面が出る（ADR-008）", async ({ page }) => {
  await page.context().route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
  await page.goto(`${hostSite}/pricing?embed=npm`);
  await expect(page.locator('script[src$="/overlay.js"]')).toHaveCount(0);
  // The package's entry loads the screens' own file on init (packages/overlay/src/index.ts).
  const mark = page.locator("wild-thread-root").locator(".wt-mark-button");
  await expect(mark).toHaveAttribute("aria-label", /^コメント/);
  const started = await page.evaluate(() => (window as { __wildThread?: { server: string } }).__wildThread?.server);
  expect(started).toBe(admin);
});
