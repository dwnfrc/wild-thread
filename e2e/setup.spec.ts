// はじめる → 設定 → 招待リンクから参加 on a server nobody has begun (design-spec 6.8, 6.4; Step 10's goal), and the local
// mode's first round: はじめる → a comment without a sign-in → another person's comment file arriving (2.2, 6.12). It runs
// only on such a server and is skipped on the demo data; make e2e-empty starts one for each mode (docs/03_dev-setup.md).
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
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
const mark = (page: Page) => page.locator("wild-thread-root").locator(".wt-mark-button");
const pins = (page: Page) => page.locator("wild-thread-root").locator(".wt-pin:not([hidden])");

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
    // Too short a password is pointed out under its field, and nothing is sent.
    await owner.getByLabel("パスワード").fill("short");
    await owner.getByRole("button", { name: "はじめる" }).click();
    await expect(owner.locator(".wt-field__error")).toHaveText("パスワードは8文字以上にしてください");
    await expect(owner).toHaveURL(`${admin}/setup`);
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

  test("まだコメントがなければ、一覧は「まだコメントはありません」、ページは未解決0件でピンがない", async () => {
    await owner.goto(`${admin}/comments`);
    await expect(owner.locator(".wt-inbox__notice")).toHaveText("まだコメントはありません");
    const page = await owner.context().newPage();
    await page.goto(`${hostSite}/pricing`);
    await mark(page).click();
    await page.getByRole("menuitem", { name: "ログイン" }).click();
    // Already signed in on the admin: it goes straight back with a login code (design-spec 6.7).
    await page.waitForURL(`${hostSite}/pricing`);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決0件");
    await expect(pins(page)).toHaveCount(0);
    await page.close();
    // The next steps start from the settings.
    await owner.goto(`${admin}/settings`);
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

  // Here rather than on the demo data, where make e2e's sign-ins come close to ten a minute (02-01, section 7).
  test("ログイン：違うパスワードはボタンの上に「メールアドレスかパスワードが違います」。Enter でもログインできる（6.7）", async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale: "ja-JP" });
    await stayLocal(context);
    const page = await context.newPage();
    await page.goto(`${admin}/login`);
    await page.getByLabel("メールアドレス").fill("member@e2e.example");
    await page.getByLabel("パスワード").fill("not-the-password");
    await page.getByRole("button", { name: "ログイン" }).click();
    await expect(page.getByRole("alert")).toHaveText("メールアドレスかパスワードが違います");
    await expect(page.getByLabel("メールアドレス")).toHaveValue("member@e2e.example");
    await page.getByLabel("パスワード").fill("e2e-password");
    await page.getByLabel("パスワード").press("Enter");
    await page.waitForURL(`${admin}/comments`);
    await expect(page.locator(".wt-admin__name")).toHaveText("メンバー");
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

test.describe("はじめる → コメント一覧 → 設定 → コメント → ほかの人のファイル（ローカル）", () => {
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

  test("ログインせずにコメントし、一覧で見る。ほかの人のコメントのファイルを置くと、開き直したページと一覧に出る（6.12）", async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale: "ja-JP", timezoneId: "Asia/Tokyo" });
    await stayLocal(context);
    const page = await context.newPage();
    await page.goto(`${hostSite}/pricing`);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決0件");
    await expect(pins(page)).toHaveCount(0);

    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    await page.getByRole("heading", { name: "シンプルな料金プラン" }).click();
    await page.getByRole("textbox", { name: "コメント" }).fill("見出しを短く");
    await page.getByRole("button", { name: "コメント", exact: true }).click();
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決1件");
    await expect(pins(page)).toHaveCount(1);

    const list = await context.newPage();
    await list.goto(`${admin}/comments`);
    await expect(list.locator(".wt-row")).toHaveCount(1);
    await expect(list.locator(".wt-row")).toContainText("見出しを短く");
    await expect(list.locator(".wt-row")).toContainText("オーナー");

    // 佐藤 commented on another PC and pushed; this repository pulled the files (ADR-025). The server reads them
    // within a few seconds.
    // The e2e container sees the server's data only where make e2e-empty puts it (inside the repository).
    const dataDir = process.env.DATA_DIR;
    if (!dataDir?.startsWith("./.e2e-data/")) throw new Error(`run it with make e2e-empty (DATA_DIR is ${dataDir})`);
    const threadId = crypto.randomUUID();
    const commentId = crypto.randomUUID();
    const folder = join(dataDir, "threads", threadId);
    await mkdir(join(folder, "comments"), { recursive: true });
    const file = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
    await writeFile(
      join(folder, "comments", `${commentId}.json`),
      file({
        format: "wild-thread/v1",
        id: commentId,
        authorName: "佐藤",
        body: "申し込みボタンの色を変えてください",
        createdAt: "2026-12-10T10:00:00+09:00",
      }),
    );
    await writeFile(
      join(folder, "thread.json"),
      file({
        format: "wild-thread/v1",
        id: threadId,
        pagePath: "/pricing",
        anchor: {
          version: 1,
          kind: "element",
          selector: "#cta-standard",
          text: "申し込みはこちら",
          prefix: null,
          suffix: null,
        },
        pageVersion: null,
        firstCommentId: commentId,
        createdAt: "2026-12-10T10:00:00+09:00",
      }),
    );

    // The page stays open: opening the comment list on it asks again, and 佐藤's comment joins the rows in the page's
    // order (the heading above the button), with its pin and the mark's count (design-spec 6.13).
    const panel = page.locator("wild-thread-root").locator(".wt-panel");
    await expect(async () => {
      if (await panel.isVisible()) await panel.getByRole("button", { name: "閉じる" }).click();
      await mark(page).click();
      await page.getByRole("menuitem", { name: "コメント一覧" }).click();
      await expect(panel.locator(".wt-panel-row")).toHaveCount(2, { timeout: 2000 });
    }).toPass({ timeout: 15000 });
    await expect(panel.locator(".wt-panel-row__text")).toHaveText([
      "見出しを短く",
      "申し込みボタンの色を変えてください",
    ]);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決2件");
    await expect(page.getByRole("button", { name: "佐藤のコメント" })).toBeVisible();
    await list.reload();
    await expect(list.locator(".wt-row")).toHaveCount(2);
    await expect(list.locator(".wt-row").filter({ hasText: "申し込みボタンの色を変えてください" })).toContainText(
      "佐藤",
    );
    await context.close();
  });
});
