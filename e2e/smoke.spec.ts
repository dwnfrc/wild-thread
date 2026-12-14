import { expect, test } from "@playwright/test";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;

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
