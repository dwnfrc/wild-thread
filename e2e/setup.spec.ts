// はじめる → 設定 → 招待リンクから参加 on a server nobody has begun (design-spec 6.8, 6.4; Step 10's goal). It runs only
// on such a server and is skipped on the demo data; how to start one is in docs/03_dev-setup.md.
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from "@playwright/test";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;
test.use({ locale: "ja-JP", timezoneId: "Asia/Tokyo" });
// One flow, step by step: each test starts where the one before left the server.
test.describe.configure({ mode: "serial" });

async function siteOf(request: APIRequestContext) {
  const res = await request.post(`${admin}/rpc/site/check`, { data: {}, headers: { origin: hostSite } });
  return ((await res.json()) as { json: { mode: "shared" | "local"; needsSetup: boolean } }).json;
}

async function stayLocal(context: BrowserContext) {
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
}

const section = (page: Page, title: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

test.describe("はじめる → 設定 → 参加（共有）", () => {
  let owner: Page;
  let memberLink = "";
  let guestLink = "";

  test.beforeAll(async ({ request, browser }) => {
    const site = await siteOf(request);
    test.skip(!site.needsSetup || site.mode !== "shared", "アカウントのない共有のサーバーでだけ流す");
    const context = await browser.newContext({ locale: "ja-JP", timezoneId: "Asia/Tokyo" });
    await stayLocal(context);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: admin });
    owner = await context.newPage();
  });

  test("はじめると、オーナーになって設定へ進む", async () => {
    await owner.goto(`${admin}/`);
    await owner.waitForURL(`${admin}/setup`);
    await owner.getByLabel("プロジェクト名").fill("E2E プロジェクト");
    await owner.getByLabel("名前").fill("オーナー");
    await owner.getByLabel("メールアドレス").fill("owner@e2e.example");
    await owner.getByLabel("パスワード").fill("e2e-password");
    await owner.getByRole("button", { name: "はじめる" }).click();
    await owner.waitForURL(`${admin}/settings`);
    await expect(owner.locator(".wt-admin__project")).toHaveText("E2E プロジェクト");
    await expect(section(owner, "サイトの URL")).toContainText("サイトの URL がありません");
    await expect(section(owner, "メンバー").locator("li")).toHaveCount(1);
  });

  test("サイトの URL を足し、招待リンクを写す", async () => {
    await owner.getByLabel("追加するサイトの URL").fill(hostSite);
    await owner.getByRole("button", { name: "追加" }).click();
    await expect(section(owner, "サイトの URL").locator("li")).toHaveCount(1);
    for (const [role, label] of [
      ["member", "メンバー用"],
      ["guest", "ゲスト用"],
    ] as const) {
      const row = section(owner, "招待リンク").locator("li").filter({ hasText: label });
      await row.getByRole("button", { name: "コピー" }).click();
      await expect(row).toContainText("コピーしました");
      const link = await owner.evaluate(() => navigator.clipboard.readText());
      expect(link).toMatch(`${admin}/invite/`);
      if (role === "member") memberLink = link;
      else guestLink = link;
    }
  });

  test("招待リンクから参加すると、そのロールでコメント一覧に入る", async ({ browser }) => {
    const context = await browser.newContext({ locale: "ja-JP", timezoneId: "Asia/Tokyo" });
    await stayLocal(context);
    const page = await context.newPage();
    await page.goto(memberLink);
    await expect(page.getByRole("heading", { name: "「E2E プロジェクト」のレビューに招待されています" })).toBeVisible();
    await expect(page.getByText("メンバーとして参加します")).toBeVisible();
    await page.getByLabel("名前").fill("メンバー");
    await page.getByLabel("メールアドレス").fill("owner@e2e.example");
    await page.getByLabel("パスワード").fill("e2e-password");
    await page.getByRole("button", { name: "アカウントを作成して参加" }).click();
    await expect(page.locator(".wt-field__error")).toHaveText("このメールアドレスはすでに使われています");
    await page.getByLabel("メールアドレス").fill("member@e2e.example");
    await page.getByRole("button", { name: "アカウントを作成して参加" }).click();
    await page.waitForURL(`${admin}/comments`);
    await expect(page.locator(".wt-admin__name")).toHaveText("メンバー");
    await expect(page.getByRole("link", { name: "設定" })).toHaveCount(0);
    await context.close();
  });

  test("再発行した招待リンクは使えない。メンバーは削除できる", async ({ browser }) => {
    await owner.reload();
    await section(owner, "招待リンク")
      .locator("li")
      .filter({ hasText: "ゲスト用" })
      .getByRole("button", { name: "再発行" })
      .click();
    await owner.getByRole("alertdialog").getByRole("button", { name: "再発行" }).click();
    await expect(section(owner, "招待リンク").locator("li").filter({ hasText: "ゲスト用" })).not.toContainText(
      guestLink.split("/invite/")[1] ?? "-",
    );
    const context = await browser.newContext({ locale: "ja-JP" });
    await stayLocal(context);
    const page = await context.newPage();
    await page.goto(guestLink);
    await expect(page.getByRole("heading", { name: "この招待リンクは使えません" })).toBeVisible();
    await expect(page.locator("form")).toHaveCount(0);
    await context.close();

    const member = section(owner, "メンバー")
      .locator("li")
      .filter({ hasText: "メンバー" })
      .filter({ hasNotText: "オーナー" });
    await expect(member).toContainText("member@e2e.example");
    await member.getByRole("button", { name: "削除" }).click();
    await owner.getByRole("alertdialog").getByRole("button", { name: "削除" }).click();
    await expect(section(owner, "メンバー").locator("li")).toHaveCount(1);
  });
});

test.describe("はじめる → コメント一覧 → 設定（ローカル）", () => {
  test.beforeAll(async ({ request }) => {
    const site = await siteOf(request);
    test.skip(!site.needsSetup || site.mode !== "local", "まだはじめていないローカルのサーバーでだけ流す");
  });

  test("はじめるとコメント一覧へ進み、設定にはサイトの URL だけがある", async ({ page }) => {
    await page.context().route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
    await page.goto(`${admin}/`);
    await page.waitForURL(`${admin}/setup`);
    await expect(page.getByLabel("メールアドレス")).toHaveCount(0);
    await page.getByLabel("プロジェクト名").fill("E2E プロジェクト");
    await page.getByLabel("名前").fill("オーナー");
    await page.getByRole("button", { name: "はじめる" }).click();
    await page.waitForURL(`${admin}/comments`);
    await expect(page.locator(".wt-inbox__notice")).toHaveText("まだコメントはありません");

    // A list opened from a page of this PC adds the page's address to the site URLs (ADR-024).
    await page.goto(`${admin}/comments?from=${encodeURIComponent(hostSite)}`);
    await page.getByRole("link", { name: "設定" }).click();
    await page.waitForURL(`${admin}/settings`);
    const line = section(page, "サイトの URL").locator("li").filter({ hasText: hostSite });
    await expect(line).toHaveCount(1);
    await expect(section(page, "招待リンク")).toHaveCount(0);
    // Removed without asking: it only leaves the 開く環境 (design-spec 6.4).
    await line.getByRole("button", { name: "削除" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(section(page, "サイトの URL")).toContainText("サイトの URL がありません");
  });
});
