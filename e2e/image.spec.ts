// The release image as docs/04_deployment-procedure.md (section 4) runs it: はじめる → コメント → 管理画面で見る, in the
// shared and the local mode. scripts/image-check.sh starts the image without any network and runs this spec inside
// its network, so the page-side screens, the admin and the fonts must all come from the image. Elsewhere it is skipped.
import { createServer, type Server } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { expectFavicons } from "./icons";

const mode = process.env.IMAGE_CHECK;
const server = "http://localhost:4310";
test.use({ locale: "ja-JP", timezoneId: "Asia/Tokyo" });

const mark = (page: Page) => page.locator("wild-thread-root").locator(".wt-mark-button");

/**
 * A page of the project's site, served on this network's localhost by the test itself: a page answered inside the
 * browser (page.route) counts as a public address, and Chrome would keep it from loading /overlay.js off localhost.
 */
async function sitePage(page: Page, origin: string) {
  const port = Number(new URL(origin).port);
  const site = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="ja"><meta charset="utf-8"><title>Acme Notes</title>
      <main><h1>料金</h1><p id="price">年額なら2か月分お得</p></main>
      <script src="${server}/overlay.js" defer></script>`);
  });
  await new Promise<void>((resolve) => site.listen(port, "127.0.0.1", resolve));
  sites.push(site);
  await page.goto(`${origin}/pricing`);
}

const sites: Server[] = [];
test.afterEach(async () => {
  for (const site of sites.splice(0)) await new Promise((resolve) => site.close(resolve));
});

async function comment(page: Page, text: string) {
  await mark(page).click();
  await page.getByRole("menuitem", { name: "コメントを追加" }).click();
  await page.locator("#price").click();
  const field = page.getByRole("textbox", { name: "コメント" });
  await expect(field).toBeFocused();
  await field.fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("wild-thread-root").getByRole("status")).toHaveText("コメントしました");
}

async function seenInAdmin(page: Page, text: string) {
  await page.goto(`${server}/comments`);
  await expect(page.locator(".wt-row").filter({ hasText: text })).toHaveCount(1);
  // The built admin's favicons are served from the image's /assets/.
  for (const href of await expectFavicons(page)) expect(href.startsWith(`${server}/assets/`), href).toBe(true);
}

/** The fonts come from the image itself (ADR-009): the server finds them in its node_modules, installing nothing. */
async function fontsFromImage(page: Page) {
  // Loaded for text in each script, as the screens would: the faces are split by unicode-range.
  const loaded = (font: string, text: string) =>
    page.evaluate(([f, t]) => document.fonts.load(f, t).then((faces) => faces.length), [font, text] as const);
  expect(await loaded('14px "wt-inter"', "Comment")).toBeGreaterThan(0);
  expect(await loaded('14px "wt-noto-sans-jp"', "コメント")).toBeGreaterThan(0);
}

test("共有：はじめる → サイトの URL → ログイン → コメント → 管理画面で見る", async ({ page }) => {
  test.skip(mode !== "shared", "scripts/image-check.sh が共有のイメージで流す");
  await page.goto(server);
  await page.waitForURL(`${server}/setup`);
  await page.getByLabel("プロジェクト名").fill("イメージの確認");
  await page.getByLabel("名前").fill("加藤");
  await page.getByLabel("メールアドレス").fill("kato@example.com");
  await page.getByLabel("パスワード").fill("image-check-password");
  await page.getByRole("button", { name: "はじめる" }).click();
  await page.waitForURL(`${server}/settings`);
  await page.getByLabel("追加するサイトの URL").fill("http://localhost:4320");
  await page.getByRole("button", { name: "追加" }).click();
  await expect(page.locator(".wt-settings__lines li").filter({ hasText: "http://localhost:4320" })).toHaveCount(1);

  await sitePage(page, "http://localhost:4320");
  await expect(mark(page)).toHaveAttribute("aria-label", "コメント");
  await mark(page).click();
  // Signed in on the admin already: the sign-in hands a login code back to the page at once.
  await page.getByRole("menuitem", { name: "ログイン" }).click();
  await page.waitForURL("http://localhost:4320/pricing");
  await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決0件");
  await fontsFromImage(page);
  await comment(page, "イメージから：税込か税抜きか");
  await seenInAdmin(page, "イメージから：税込か税抜きか");
});

test("ローカル：はじめる → ログインせずにコメント → 管理画面で見る", async ({ page }) => {
  test.skip(mode !== "local", "scripts/image-check.sh がローカルのイメージで流す");
  await page.goto(server);
  await page.waitForURL(`${server}/setup`);
  await page.getByLabel("プロジェクト名").fill("イメージの確認");
  await page.getByLabel("名前").fill("加藤");
  await page.getByRole("button", { name: "はじめる" }).click();
  await page.waitForURL(`${server}/comments`);

  await sitePage(page, "http://localhost:5173");
  await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決0件");
  await fontsFromImage(page);
  await comment(page, "イメージから：ローカルのコメント");
  await seenInAdmin(page, "イメージから：ローカルのコメント");
});
