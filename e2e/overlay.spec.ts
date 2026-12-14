// コメント表示 and スレッド on the fictional site, from overlay.js (design-spec 6.1, 6.2; Step 8), and the sign-in that
// brings a login code back to the page (6.7, 02-01 section 2). The tests run against the dev server in whichever
// mode it was started (make dev, make dev-local) and remove the comments they make, since it holds the dev data.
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

const mark = (page: Page) => page.locator("wild-thread-root").locator(".wt-mark-button");
const pins = (page: Page) => page.locator("wild-thread-root").locator(".wt-pin:not([hidden])");

async function signInOnAdmin(page: Page, email: string) {
  await page.goto(`${admin}/login`);
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン" }).click();
  await page.waitForURL(`${admin}/comments`);
}

/** Removes comments a test made, as the owner (the shared mode's member cannot delete). */
async function remove(context: BrowserContext, mode: "shared" | "local", ids: string[]) {
  if (ids.length === 0) return;
  const page = await context.newPage();
  if (mode === "shared") await signInOnAdmin(page, "kato@example.com");
  else await page.goto(`${admin}/comments`);
  for (const threadId of ids) {
    const status = await page.evaluate(
      (id) =>
        fetch("/rpc/thread/delete", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: { threadId: id } }),
        }).then((r) => r.status),
      threadId,
    );
    expect(status).toBe(200);
  }
  await page.close();
}

type Saved = Awaited<ReturnType<BrowserContext["storageState"]>>;

test.describe("コメント表示とスレッド", () => {
  let mode: "shared" | "local";
  /** 佐藤's session (the admin's cookie and the page's token), so that most tests need no sign-in of their own. */
  let member: Saved | undefined;
  const made: string[] = [];

  test.beforeAll(async ({ request, browser }) => {
    mode = await modeOf(request);
    if (mode === "local") return;
    const context = await browser.newContext({ locale: "ja-JP" });
    await stayLocal(context);
    const page = await context.newPage();
    await signInOnAdmin(page, "sato@example.com");
    await page.goto(`${admin}/login?return=${encodeURIComponent(`${hostSite}/pricing`)}`);
    await page.waitForURL(`${hostSite}/pricing`);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    member = await context.storageState();
    await context.close();
  });
  test.beforeEach(async ({ context }) => {
    await stayLocal(context);
  });
  test.afterEach(async ({ browser }) => {
    const context = await browser.newContext({ locale: "ja-JP" });
    await stayLocal(context);
    await remove(context, mode, made.splice(0));
    await context.close();
  });

  /**
   * The pricing page ready to comment: in the shared mode signed in as 佐藤 (a member) through the page's own
   * ログイン, in the local mode as it is.
   */
  async function signInFromPage(page: Page) {
    await page.goto(`${hostSite}/pricing`);
    if (mode === "shared") {
      await expect(mark(page)).toHaveAttribute("aria-label", "コメント");
      await mark(page).click();
      await page.getByRole("menuitem", { name: "ログイン" }).click();
      await page.waitForURL(/\/login\?return=/);
      await expect(page.getByText("ログインすると http://localhost:4320 に戻ります")).toBeVisible();
      await page.getByLabel("メールアドレス").fill("sato@example.com");
      await page.getByLabel("パスワード").fill(password);
      await page.getByRole("button", { name: "ログイン" }).click();
      await page.waitForURL(`${hostSite}/pricing`);
    }
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    // The login code is gone from the URL as soon as it is read (02-01, section 2).
    expect(new URL(page.url()).hash).toBe("");
  }

  /** The pricing page with 佐藤's saved session (shared) or as it is (local). */
  async function openPricing(browser: Browser): Promise<Page> {
    const context = await browser.newContext({
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
      storageState: member,
    });
    await stayLocal(context);
    const page = await context.newPage();
    await page.goto(`${hostSite}/pricing`);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    return page;
  }

  test("ログイン → 箇所を選んでコメント → ピンを開いて返信 → 解決（design-spec 2.2 のコアフロー）", async ({
    page,
  }) => {
    await signInFromPage(page);
    await expect(pins(page)).toHaveCount(2);

    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    await expect(page.getByText("コメントする場所をクリック")).toBeVisible();
    // While choosing, pressing a link of the page picks it instead of following it (the link goes to /).
    const created = page.waitForResponse((r) => r.url().endsWith("/rpc/thread/create"));
    await page.getByRole("link", { name: "機能" }).click();
    await expect(page.locator("wild-thread-root").getByText("機能", { exact: true })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/pricing");
    const field = page.getByRole("textbox", { name: "コメント" });
    await expect(field).toBeFocused();
    await expect(page.getByRole("button", { name: "コメント", exact: true })).toBeDisabled();
    await field.fill("税込か税抜きかを書いてください");
    await page.keyboard.press("Control+Enter");
    const { json } = (await (await created).json()) as { json: { thread: { id: string } } };
    made.push(json.thread.id);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決4件");
    await expect(page.locator("wild-thread-root").getByRole("status")).toHaveText("コメントしました");
    const author = mode === "shared" ? "佐藤" : "加藤";
    // Pins follow the page's order, so the new one on the header's link is the first (the local demo has another
    // of 加藤's, so the name alone would not tell).
    await expect(pins(page)).toHaveCount(3);
    const pin = pins(page).first();
    await expect(pin).toHaveAttribute("aria-label", `${author}のコメント`);

    await pin.click();
    await expect(pin).toHaveAttribute("aria-expanded", "true");
    // Pressing the open pin closes its window (it does not close and open again).
    await pin.click();
    await expect(pin).toHaveAttribute("aria-expanded", "false");
    await pin.click();
    await expect(pin).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("textbox", { name: "返信" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(pin).toHaveAttribute("aria-expanded", "false");
    await expect(pin).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(pin).toHaveAttribute("aria-expanded", "true");
    const reply = page.getByRole("textbox", { name: "返信" });
    await reply.fill("内税です");
    await page.getByRole("button", { name: "返信", exact: true }).click();
    await expect(page.locator("wild-thread-root").getByText("内税です")).toBeVisible();
    await expect(reply).toHaveValue("");

    await page.getByRole("button", { name: "解決", exact: true }).click();
    await expect(pins(page)).toHaveCount(2);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    await expect(mark(page)).toBeFocused();
  });

  test("対象が見つからないコメントは、右下の印の上に、コメントしたときの画面と開く", async ({ browser }) => {
    const page = await openPricing(browser);
    await mark(page).click();
    await page.getByRole("menuitem", { name: "対象が見つからないコメント 1件" }).click();
    const window = page.locator("wild-thread-root").getByRole("dialog");
    await expect(window.getByText("対象が見つからない", { exact: true })).toBeVisible();
    await expect(window.getByText("「年額なら2か月分お得」")).toBeVisible();
    await expect(window.getByRole("img", { name: "コメントしたときの画面" })).toBeVisible();
    const [win, dock] = await Promise.all([window.boundingBox(), mark(page).boundingBox()]);
    expect(win && dock && win.y + win.height <= dock.y).toBe(true);
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await expect(mark(page)).toBeFocused();
  });

  test("キーボードで場所を選び、Esc でやめるとフォーカスは印に戻る（design-spec 6.10）", async ({ browser }) => {
    const page = await openPricing(browser);
    await mark(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "コメントを追加" })).toBeFocused();
    await page.keyboard.press("Enter");
    const stop = page.getByRole("button", { name: "コメントをやめる" });
    await expect(stop).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(page.locator("wild-thread-root").locator(".wt-highlight--hover")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "コメント" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("textbox", { name: "コメント" })).toHaveCount(0);
    await expect(mark(page)).toBeFocused();
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
  });

  test("先にページのテキストを選ぶと、場所を選ばずにそのテキストで入力欄が開く", async ({ browser }) => {
    const page = await openPricing(browser);
    await page.getByText("年額なら1か月分お得").selectText();
    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    await expect(page.locator("wild-thread-root").getByText("「年額なら1か月分お得」")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "コメント" })).toBeFocused();
    await page.getByRole("button", { name: "キャンセル" }).click();
    await expect(page.getByRole("textbox", { name: "コメント" })).toHaveCount(0);
  });

  test("コメントを送ったときにログインが切れていたら、入力欄と文を残し、印は未ログインにする（6.1）", async ({
    browser,
  }) => {
    test.skip(mode === "local", "the local mode has no sign-in");
    const page = await openPricing(browser);
    // The server answers as it does for a removed or expired token; nothing is created.
    await page.route("**/rpc/thread/create", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({
          json: {
            defined: true,
            code: "UNAUTHORIZED",
            status: 401,
            message: "sign in first",
            data: { reason: "NOT_SIGNED_IN", requestId: "e2e" },
          },
        }),
      }),
    );
    await page.getByText("年額なら1か月分お得").selectText();
    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    const field = page.getByRole("textbox", { name: "コメント" });
    await field.fill("税込か税抜きかを書いてください");
    await page.keyboard.press("Control+Enter");
    await expect(page.locator("wild-thread-root").locator(".wt-window__error")).toHaveText("コメントできませんでした");
    await expect(field).toHaveValue("税込か税抜きかを書いてください");
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント");
    await expect(pins(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(mark(page)).toBeFocused();
    await mark(page).click();
    await expect(page.getByRole("menuitem", { name: "ログイン" })).toBeVisible();
  });

  test("サイトの URL に当てはまらないページ（127.0.0.1）には何も出さない", async ({ page }) => {
    test.skip(mode === "local", "127.0.0.1 is this PC's address, where the local mode draws");
    await page.goto(`http://127.0.0.1:${process.env.HOST_SITE_PORT ?? 4320}/pricing`);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("wild-thread-root")).toHaveCount(0);
  });

  test("一覧から開いた解決済みのコメントは、開いている間だけ輪付きのピンで出す", async ({ browser }) => {
    const page = await openPricing(browser);
    const id = await page.evaluate(
      async ({ server, shared }) => {
        const token = JSON.parse(localStorage.getItem(`wild-thread:${server}`) ?? "{}").token?.value;
        const res = await fetch(`${server}/rpc/thread/list`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(shared ? { authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ json: { status: "resolved", pagePath: "/" } }),
        });
        const body = (await res.json()) as { json: { threads: { id: string; anchor: { text: string } }[] } };
        return body.json.threads.find((t) => t.anchor.text === "3つの特長")?.id;
      },
      { server: admin, shared: mode === "shared" },
    );
    expect(id).toBeTruthy();
    await page.goto(`${hostSite}/#wild-thread=${id}`);
    const window = page.locator("wild-thread-root").getByRole("dialog");
    await expect(window.getByText("解決済み")).toBeVisible();
    await expect(page.getByRole("button", { name: "未解決に戻す" })).toBeVisible();
    const pin = page.getByRole("button", { name: "田中のコメント" });
    await expect(pin).toHaveAttribute("aria-expanded", "true");
    expect(new URL(page.url()).hash).toBe("");
    await page.keyboard.press("Escape");
    await expect(pin).toHaveCount(0);
  });
});
