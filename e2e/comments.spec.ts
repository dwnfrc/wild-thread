// コメント一覧 in the admin (design-spec 6.3, 6.5; Step 9). The tests run against the dev server in whichever mode it
// was started (make dev, make dev-local) and leave the dev data as they found it: a status they change is changed
// back, and a comment they import is deleted.
import { readFile } from "node:fs/promises";
import { type APIRequestContext, type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;
const password = process.env.SEED_PASSWORD || "wild-thread-demo";
test.use({ locale: "ja-JP", timezoneId: "Asia/Tokyo" });

async function modeOf(request: APIRequestContext): Promise<"shared" | "local"> {
  const res = await request.post(`${admin}/rpc/site/check`, { data: {}, headers: { origin: hostSite } });
  return ((await res.json()) as { json: { mode: "shared" | "local" } }).json.mode;
}

/** Nothing may leave this PC: the demo's site URLs include real hosting domains (https://*-myteam.vercel.app). */
async function stayLocal(context: BrowserContext) {
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
}

type Saved = Awaited<ReturnType<BrowserContext["storageState"]>>;
const people = {
  owner: "kato@example.com",
  member: "sato@example.com",
  guest: "tanaka@client.example.jp",
} as const;
type Who = keyof typeof people;

const rows = (page: Page) => page.locator(".wt-row");
const detail = (page: Page) => page.locator(".wt-detail");

test.describe("コメント一覧", () => {
  let mode: "shared" | "local";
  /** One sign-in per person: Better Auth allows ten a minute (02-01, section 7). */
  const sessions: Partial<Record<Who, Saved>> = {};

  test.beforeAll(async ({ request, browser }) => {
    mode = await modeOf(request);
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

  /** The comment list as `who` (shared), or as it is (local). */
  async function open(browser: Browser, who: Who, path = "/comments", options: { width?: number } = {}) {
    const context = await browser.newContext({
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
      storageState: mode === "shared" ? sessions[who] : undefined,
      ...(options.width
        ? { viewport: { width: options.width, height: 812 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 860 } }),
    });
    await stayLocal(context);
    const page = await context.newPage();
    await page.goto(`${admin}${path}`);
    return { context, page };
  }

  test("未解決が並び、1件目が開く。行を押すとその中身が開く", async ({ browser }) => {
    const { page } = await open(browser, "owner");
    await expect(page.getByRole("heading", { name: "コメント" })).toBeVisible();
    await expect(page.locator(".wt-admin__count")).toHaveText("未解決 4件");
    await expect(rows(page)).toHaveCount(4);
    await expect(rows(page).first()).toHaveAttribute("aria-current", "true");

    // The comment on the heading of the top page (design-spec 8): one comment, no replies.
    const row = rows(page).filter({ hasText: "見出しの上の余白が狭い" });
    await row.click();
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(detail(page).getByText("チームのメモを、ひとつに")).toBeVisible();
    expect(new URL(page.url()).searchParams.get("thread")).toMatch(/^[0-9a-f-]{36}$/);
  });

  test("ページ上のメニューから開くと、そのページで絞り、開く環境はそのページになる", async ({ browser }) => {
    const { page } = await open(browser, "owner", `/comments?page=%2Fpricing&from=${encodeURIComponent(hostSite)}`);
    await expect(rows(page)).toHaveCount(3);
    await expect(page.locator(".wt-select--chip .wt-select__value")).toHaveText("/pricing");
    await expect(page.locator(".wt-select--field .wt-select__value")).toHaveText(new URL(hostSite).host);
  });

  test("ページで開くと、そのページでそのコメントが開く（共有はログインのコードを付ける）", async ({ browser }) => {
    const { context, page } = await open(
      browser,
      "owner",
      `/comments?page=%2Fpricing&from=${encodeURIComponent(hostSite)}`,
    );
    await rows(page).filter({ hasText: "The yearly plan price looks wrong." }).click();
    const [tab] = await Promise.all([
      context.waitForEvent("page"),
      detail(page)
        .getByRole("button", { name: /ページで開く/ })
        .click(),
    ]);
    await tab.waitForURL(`${hostSite}/pricing`);
    const window = tab.locator("wild-thread-root").locator(".wt-window");
    await expect(window).toContainText("The yearly plan price looks wrong.");
    // The page took the thread and the code out of its address as soon as it read them (02-01, section 2).
    expect(new URL(tab.url()).hash).toBe("");
  });

  test("* だけで当てはまるページから開いたときは、コードを付けずにそのオリジンで開く（ADR-020）", async ({
    browser,
  }) => {
    test.skip(mode === "local", "共有の決まり");
    const preview = "https://pr-128-myteam.vercel.app";
    const { context, page } = await open(browser, "owner", `/comments?from=${encodeURIComponent(preview)}`);
    // stayLocal refuses the request; what matters is where the tab went, and that no login code was asked for (the
    // code would ride in the hash, which a request does not carry).
    let codes = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/rpc/auth/createLoginCode")) codes++;
    });
    const sent = new Promise<string>((resolve) => {
      context.on("request", (request) => {
        if (request.url().startsWith(preview)) resolve(request.url());
      });
    });
    await detail(page)
      .getByRole("button", { name: /ページで開く/ })
      .click();
    const url = new URL(await sent);
    expect(url.origin).toBe(preview);
    expect(codes).toBe(0);
  });

  test("エクスポート：Markdown をコピー、Markdown と JSON をダウンロード", async ({ browser }) => {
    test.skip(mode === "local", "ローカルのオーナーも同じ操作。共有の決まりで確かめる");
    const { context, page } = await open(browser, "owner");
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: admin });

    await page.getByRole("button", { name: "エクスポート" }).click();
    await page.getByRole("menuitem", { name: "Markdown をコピー" }).click();
    await expect(page.locator(".wt-inbox__tools .wt-result")).toHaveText("コピーしました");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("## /pricing");
    // Brief: gone after a few seconds (design-spec 6.3).
    await expect(page.locator(".wt-inbox__tools .wt-result")).toHaveText("", { timeout: 5000 });

    await page.getByRole("button", { name: "エクスポート" }).click();
    const [markdown] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: "Markdown をダウンロード" }).click(),
    ]);
    expect(markdown.suggestedFilename()).toMatch(/^wild-thread-\d{4}-\d{2}-\d{2}\.md$/);
    expect(await readFile(await markdown.path(), "utf8")).toContain("割引は2か月分ではなく1か月分です");

    await page.getByRole("button", { name: "エクスポート" }).click();
    const [json] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: "JSON をダウンロード" }).click(),
    ]);
    expect(json.suggestedFilename()).toMatch(/^wild-thread-\d{4}-\d{2}-\d{2}\.json$/);
    const file = JSON.parse(await readFile(await json.path(), "utf8")) as { format: string; threads: unknown[] };
    expect(file.format).toBe("wild-thread/v1");
    // The filter is 未解決: four open comments (design-spec 8).
    expect(file.threads).toHaveLength(4);
  });

  // The demo comments stay as they are (their order is the mock's): status changes are tried on an imported one.
  test("インポートしたコメントを、解決し、未解決に戻し、⋯ から削除する", async ({ browser }) => {
    const id = crypto.randomUUID();
    const { page } = await open(browser, "owner");
    const importFile = {
      format: "wild-thread/v1",
      threads: [
        {
          id,
          pagePath: "/e2e-import",
          anchor: { version: 1, kind: "text", selector: "main p", text: "E2E の箇所", prefix: null, suffix: null },
          status: "open",
          comments: [{ authorName: "E2E", body: "インポートしたコメント" }],
        },
      ],
    };
    try {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.getByRole("button", { name: "インポート" }).click(),
      ]);
      await chooser.setFiles({
        name: "import.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(importFile)),
      });
      await expect(page.locator(".wt-inbox__tools .wt-result")).toHaveText("1件追加、0件更新しました");
      await expect(page.locator(".wt-admin__count")).toHaveText("未解決 5件");

      // Its page alone, so that each change empties the list and focus has to move to what replaced it.
      await page.locator(".wt-select--chip").click();
      await page.getByRole("option", { name: "/e2e-import" }).click();
      const row = rows(page).filter({ hasText: "インポートしたコメント" });
      await expect(rows(page)).toHaveCount(1);
      await detail(page).getByRole("button", { name: "解決" }).click();
      await expect(page.getByRole("status").filter({ hasText: "解決しました" })).toBeAttached();
      await expect(row).toHaveCount(0);
      await expect(page.locator(".wt-inbox__notice")).toHaveText("該当するコメントはありません");
      await expect(page.locator(".wt-inbox__notice")).toBeFocused();

      await page.getByRole("button", { name: "解決済み" }).click();
      await expect(detail(page)).toContainText(/が \d{2}\/\d{2} に解決/);
      await detail(page).getByRole("button", { name: "未解決に戻す" }).click();
      await expect(row).toHaveCount(0);
      await expect(page.locator(".wt-inbox__notice")).toBeFocused();
      await page.getByRole("button", { name: "未解決", exact: true }).click();

      await page.getByRole("button", { name: "このコメントの操作" }).click();
      await page.getByRole("menuitem", { name: "削除" }).click();
      const dialog = page.getByRole("alertdialog", { name: "このコメントと返信を削除しますか？" });
      await dialog.getByRole("button", { name: "削除" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: "削除しました" })).toBeAttached();
      await expect(row).toHaveCount(0);
      // The page has no comments now, and the filter keeps it: nothing matches.
      await expect(page.locator(".wt-inbox__notice")).toBeFocused();
    } finally {
      const status = await page.evaluate(
        (threadId) =>
          fetch("/rpc/thread/delete", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ json: { threadId } }),
          }).then((r) => r.status),
        id,
      );
      expect(status).toBe(200);
    }
  });

  test("読めないファイルは「読み込めないファイルです」", async ({ browser }) => {
    const { page } = await open(browser, "owner");
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "インポート" }).click(),
    ]);
    await chooser.setFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("not json") });
    await expect(page.locator(".wt-inbox__tools .wt-result")).toHaveText("読み込めないファイルです");
  });

  test("メンバーには、エクスポート、インポート、⋯、設定が出ない", async ({ browser }) => {
    test.skip(mode === "local", "ローカルはオーナー1人");
    const { page } = await open(browser, "member");
    await expect(rows(page)).toHaveCount(4);
    await expect(detail(page).getByRole("button", { name: "解決" })).toBeVisible();
    await expect(page.getByRole("button", { name: "エクスポート" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "インポート" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "このコメントの操作" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "設定" })).toHaveCount(0);
  });

  test("ゲストには、解決も出ない", async ({ browser }) => {
    test.skip(mode === "local", "ローカルはオーナー1人");
    const { page } = await open(browser, "guest");
    await expect(rows(page)).toHaveCount(4);
    await expect(detail(page).getByRole("button", { name: /ページで開く/ })).toBeVisible();
    await expect(detail(page).getByRole("button", { name: "解決" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "エクスポート" })).toHaveCount(0);
  });

  test("スマートフォン：一覧だけを出し、行を押すと中身だけになり、戻ると一覧", async ({ browser }) => {
    const { page } = await open(browser, "owner", "/comments", { width: 375 });
    await expect(rows(page)).toHaveCount(4);
    await expect(detail(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "エクスポート" })).toBeHidden();
    const row = rows(page).filter({ hasText: "割引は2か月分ではなく1か月分です" });
    const rowId = await row.getAttribute("id");
    await row.tap();
    await expect(detail(page)).toContainText("次の更新で直します");
    await expect(rows(page)).toHaveCount(0);
    await expect(detail(page).getByRole("heading", { name: "/pricing" })).toBeFocused();
    await expect(detail(page).getByRole("button", { name: "このコメントの操作" })).toHaveCount(0);
    await page.goBack();
    await expect(rows(page)).toHaveCount(4);
    await expect(page.locator(`[id="${rowId}"]`)).toBeFocused();
  });

  test("失敗：エクスポート、コピー、削除、中身の読み込み（design-spec 6.3）", async ({ browser }) => {
    test.skip(mode === "local", "ローカルのオーナーも同じ操作。共有の決まりで確かめる");
    const { context, page } = await open(browser, "owner");
    // Requests answered in the browser: nothing reaches the dev data.
    await page.route("**/rpc/transfer/exportMarkdown", (route) => route.abort());
    await page.getByRole("button", { name: "エクスポート" }).click();
    await page.getByRole("menuitem", { name: "Markdown をダウンロード" }).click();
    await expect(page.locator(".wt-inbox__tools .wt-result")).toHaveText("エクスポートできませんでした");
    await page.unroute("**/rpc/transfer/exportMarkdown");

    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: admin });
    await page.evaluate(() => {
      navigator.clipboard.write = () => Promise.reject(new DOMException("refused", "NotAllowedError"));
    });
    await page.getByRole("button", { name: "エクスポート" }).click();
    await page.getByRole("menuitem", { name: "Markdown をコピー" }).click();
    await expect(page.locator(".wt-inbox__tools .wt-result")).toHaveText("コピーできませんでした");

    await page.route("**/rpc/thread/delete", (route) =>
      route.fulfill({ status: 500, json: { json: { defined: true, code: "INTERNAL_SERVER_ERROR", status: 500 } } }),
    );
    await page.getByRole("button", { name: "このコメントの操作" }).click();
    await page.getByRole("menuitem", { name: "削除" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "削除" }).click();
    await expect(detail(page).locator(".wt-result")).toHaveText("削除できませんでした");
    await expect(rows(page)).toHaveCount(4);

    await page.route("**/rpc/thread/get", (route) => route.abort());
    await rows(page).nth(1).click();
    const notice = page.locator(".wt-inbox .wt-inbox__notice");
    await expect(notice).toContainText("読み込めませんでした");
    await page.unroute("**/rpc/thread/get");
    await notice.getByRole("button", { name: "再試行" }).click();
    await expect(detail(page)).toBeVisible();
    await expect(detail(page).getByRole("heading")).toBeFocused();
  });

  test("ローカル：ログアウトがなく、ページで開くはコードを付けない（ADR-024）", async ({ browser }) => {
    test.skip(mode === "shared", "ローカルの決まり");
    const { context, page } = await open(
      browser,
      "owner",
      `/comments?page=%2Fpricing&from=${encodeURIComponent(hostSite)}`,
    );
    await expect(rows(page)).toHaveCount(3);
    await expect(page.getByRole("button", { name: "ログアウト" })).toHaveCount(0);
    const [tab] = await Promise.all([
      context.waitForEvent("page"),
      detail(page)
        .getByRole("button", { name: /ページで開く/ })
        .click(),
    ]);
    await tab.waitForURL(`${hostSite}/pricing`);
    await expect(tab.locator("wild-thread-root").locator(".wt-window")).toBeVisible();
  });
});
