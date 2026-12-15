// 設定 in the admin on the demo data (design-spec 6.4; Step 10). The tests leave the dev data as they found it: a site
// URL they add is removed, confirmations are cancelled, and nothing is reissued (the empty-server flow in
// setup.spec.ts reissues and removes for real).
import { type APIRequestContext, type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;
const password = process.env.SEED_PASSWORD || "wild-thread-demo";
test.use({ locale: "ja-JP", timezoneId: "Asia/Tokyo" });

async function siteOf(request: APIRequestContext) {
  const res = await request.post(`${admin}/rpc/site/check`, { data: {}, headers: { origin: hostSite } });
  return ((await res.json()) as { json: { mode: "shared" | "local"; needsSetup: boolean } }).json;
}

/** Nothing may leave this PC: the demo's site URLs include real hosting domains (https://*-myteam.vercel.app). */
async function stayLocal(context: BrowserContext) {
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
}

type Saved = Awaited<ReturnType<BrowserContext["storageState"]>>;
const people = { owner: "kato@example.com", member: "sato@example.com" } as const;
type Who = keyof typeof people;

const section = (page: Page, title: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

test.describe("設定", () => {
  let mode: "shared" | "local";
  /** One sign-in per person: Better Auth allows ten a minute (02-01, section 7). */
  const sessions: Partial<Record<Who, Saved>> = {};

  test.beforeAll(async ({ request, browser }) => {
    const site = await siteOf(request);
    test.skip(site.needsSetup, "はじめる前のサーバー（setup.spec.ts）");
    mode = site.mode;
    if (mode === "local") return;
    for (const who of Object.keys(people) as Who[]) {
      const context = await browser.newContext({ locale: "ja-JP" });
      await stayLocal(context);
      const page = await context.newPage();
      await page.goto(`${admin}/login`);
      await page.getByLabel("メールアドレス").fill(people[who]);
      await page.getByLabel("パスワード").fill(password);
      await page.getByRole("button", { name: "ログイン" }).click();
      await page.waitForURL(`${admin}/comments`);
      sessions[who] = await context.storageState();
      await context.close();
    }
  });

  async function open(browser: Browser, who: Who, options: { width?: number } = {}) {
    const context = await browser.newContext({
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
      storageState: mode === "shared" ? sessions[who] : undefined,
      viewport: options.width ? { width: options.width, height: 900 } : { width: 1280, height: 1000 },
    });
    await stayLocal(context);
    const page = await context.newPage();
    await page.goto(`${admin}/settings`);
    return { context, page };
  }

  test("項目が並ぶ。* は藍で示し、オーナーは削除できない", async ({ browser }) => {
    const { page } = await open(browser, "owner");
    await expect(page.getByRole("heading", { name: "設定", level: 1 })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "プロジェクト名" })).toHaveValue("サイトリニューアル");
    if (mode === "local") {
      await expect(section(page, "招待リンク")).toHaveCount(0);
      await expect(section(page, "メンバー")).toHaveCount(0);
      await expect(page.getByLabel("追加するサイトの URL")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "ログアウト" })).toHaveCount(0);
      return;
    }
    // The local mode takes only this PC's addresses, none with "*" (ADR-024).
    await expect(section(page, "サイトの URL").locator(".wt-settings__wild")).toHaveText("*");
    await expect(section(page, "招待リンク").locator("li")).toHaveCount(2);
    // Each line's buttons are named with the line (design-spec 6.10).
    await expect(page.getByRole("button", { name: "コピー ゲスト用", exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "削除 田中 tanaka@client.example.jp", exact: true })).toHaveCount(1);
    const owner = section(page, "メンバー").locator("li").filter({ hasText: "加藤" });
    await expect(owner).toContainText("オーナー");
    await expect(owner.getByRole("button")).toHaveCount(0);
  });

  test("URL の形の誤りと重複を、欄の下に出す。足した URL は削除できる", async ({ browser }) => {
    test.skip(mode === "local", "ローカルには追加の欄がない");
    const { page } = await open(browser, "owner");
    const field = page.getByLabel("追加するサイトの URL");
    await field.fill("staging.example");
    await page.getByRole("button", { name: "追加" }).click();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(section(page, "サイトの URL")).toContainText("URL の形が正しくありません");
    await field.fill("https://staging.example.com/pricing");
    await page.getByRole("button", { name: "追加" }).click();
    await expect(section(page, "サイトの URL")).toContainText("すでに登録されています");

    const added = "https://e2e-settings.example.com";
    await field.fill(`${added}/some/path?q=1`);
    await page.getByRole("button", { name: "追加" }).click();
    // The path and the query are cut off (design-spec 6.4).
    const line = section(page, "サイトの URL").locator("li").filter({ hasText: added });
    await expect(line).toHaveCount(1);
    await expect(field).toHaveValue("");
    await line.getByRole("button", { name: "削除" }).click();
    const dialog = page.getByRole("alertdialog", { name: `${added} を削除しますか？` });
    await expect(dialog).toContainText("このサイトでは wild-thread が表示されなくなります。");
    await dialog.getByRole("button", { name: "削除" }).click();
    await expect(line).toHaveCount(0);
    await expect(section(page, "サイトの URL").locator("li")).toHaveCount(4);
  });

  test("招待リンクをコピーすると、その行に「コピーしました」を短く出す", async ({ browser }) => {
    test.skip(mode === "local", "ローカルには招待リンクがない");
    const { context, page } = await open(browser, "owner");
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: admin });
    const row = section(page, "招待リンク").locator("li").filter({ hasText: "メンバー用" });
    await row.getByRole("button", { name: "コピー" }).click();
    await expect(row).toContainText("コピーしました");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(`${admin}/invite/`);
    await expect(row).not.toContainText("コピーしました", { timeout: 5000 });
  });

  test("メンバーの削除と再発行は確かめる（ここではキャンセルする）", async ({ browser }) => {
    test.skip(mode === "local", "ローカルにはメンバーと招待リンクがない");
    const { page } = await open(browser, "owner");
    await section(page, "メンバー")
      .locator("li")
      .filter({ hasText: "田中" })
      .getByRole("button", { name: "削除" })
      .click();
    const remove = page.getByRole("alertdialog", { name: "田中さんをプロジェクトから削除しますか？" });
    await expect(remove).toContainText("田中さんはログインできなくなります。書いたコメントは残ります。");
    await remove.getByRole("button", { name: "キャンセル" }).click();
    await expect(remove).toHaveCount(0);

    await section(page, "招待リンク")
      .locator("li")
      .filter({ hasText: "ゲスト用" })
      .getByRole("button", { name: "再発行" })
      .click();
    const reissue = page.getByRole("alertdialog", { name: "ゲスト用の招待リンクを再発行しますか？" });
    await expect(reissue).toContainText("今のリンクは使えなくなります。");
    await page.keyboard.press("Escape");
    await expect(reissue).toHaveCount(0);
    await expect(section(page, "メンバー").locator("li")).toHaveCount(3);
  });

  test("オーナーのほかが開くと、コメント一覧に送る", async ({ browser }) => {
    test.skip(mode === "local", "ローカルはオーナー1人");
    const { page } = await open(browser, "member");
    await page.waitForURL(`${admin}/comments`);
    await expect(page.getByRole("link", { name: "設定" })).toHaveCount(0);
  });

  test("スマートフォン：招待リンクの URL は2行目、メンバーのメールアドレスは名前の下", async ({ browser }) => {
    test.skip(mode === "local", "ローカルには招待リンクとメンバーがない");
    const { page } = await open(browser, "owner", { width: 375 });
    const invite = section(page, "招待リンク").locator("li").first();
    const role = await invite.locator(".wt-settings__role").boundingBox();
    const link = await invite.locator(".wt-settings__link").boundingBox();
    expect(link && role && link.y > role.y + role.height - 1).toBe(true);
    const member = section(page, "メンバー").locator("li").filter({ hasText: "佐藤" });
    const name = await member.locator("b").boundingBox();
    const email = await member.locator("small").boundingBox();
    expect(email && name && email.y > name.y + name.height - 1).toBe(true);
  });
});
