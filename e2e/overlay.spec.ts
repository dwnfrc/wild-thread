// コメント表示 and スレッド on the fictional site, from overlay.js (design-spec 6.1, 6.2; Step 8), and the sign-in that
// brings a login code back to the page (6.7, 02-01 section 2). The tests run against the dev server in whichever
// mode it was started (make dev, make dev-local) and remove the comments they make, since it holds the dev data.
import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { sessionOf } from "./sessions";
import { settled } from "./settled";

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

/** Removes comments a test made, as the owner (the shared mode's member cannot delete): `context` holds the session. */
async function remove(context: BrowserContext, ids: string[]) {
  if (ids.length === 0) return;
  const page = await context.newPage();
  await page.goto(`${admin}/comments`);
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
  /**
   * 佐藤's session (the admin's cookie and the page's token), so that most tests need no sign-in of their own: the
   * admin session of the run (e2e/sessions.ts) sends a login code back to the page, which keeps its token.
   */
  let member: Saved | undefined;
  const made: string[] = [];

  test.beforeAll(async ({ request, browser }) => {
    mode = await modeOf(request);
    if (mode === "local") return;
    const context = await browser.newContext({ locale: "ja-JP", storageState: sessionOf("member") });
    await stayLocal(context);
    const page = await context.newPage();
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
    const context = await browser.newContext({ locale: "ja-JP", storageState: sessionOf("owner") });
    await stayLocal(context);
    await remove(context, made.splice(0));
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

  /**
   * The pricing page (`query` added) with 佐藤's saved session (shared) or as it is (local). `before` runs on the page
   * before it is opened.
   */
  async function openPricing(
    browser: Browser,
    query = "",
    before?: (page: Page) => void,
    device: BrowserContextOptions = {},
  ): Promise<Page> {
    const context = await browser.newContext({
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
      storageState: member,
      ...device,
    });
    await stayLocal(context);
    const page = await context.newPage();
    before?.(page);
    await page.goto(`${hostSite}/pricing${query}`);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    return page;
  }

  // The whole round, with the comment list and export, is e2e/core-flow.spec.ts; this is the page's part in detail.
  test("ページの上で：ログイン → 箇所を選んでコメント → ピンを開いて返信 → 解決（design-spec 6.1、6.2）", async ({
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
    // Once the window has moved up for the picture it now holds.
    await expect
      .poll(async () => {
        const [win, dock] = await Promise.all([window.boundingBox(), mark(page).boundingBox()]);
        return win && dock && win.y + win.height <= dock.y;
      })
      .toBe(true);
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
    // The token the page keeps stops working, as an expired or a removed person's does: the server refuses it.
    await page.evaluate((server) => {
      const key = `wild-thread:${server}`;
      const saved = JSON.parse(localStorage.getItem(key) ?? "{}") as { token?: { value: string } };
      if (!saved.token) throw new Error("no token kept for the page");
      saved.token.value = "no-longer-valid";
      localStorage.setItem(key, JSON.stringify(saved));
    }, admin);
    const refused = page.waitForResponse((r) => r.url().endsWith("/rpc/thread/create"));
    await page.getByText("年額なら1か月分お得").selectText();
    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    await settled(page);
    const field = page.getByRole("textbox", { name: "コメント" });
    await field.fill("税込か税抜きかを書いてください");
    await page.keyboard.press("Control+Enter");
    const answer = await refused;
    expect(answer.status()).toBe(401);
    expect(((await answer.json()) as { json: { data: { reason: string } } }).json.data.reason).toBe("NOT_SIGNED_IN");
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

  test("ピンは箇所の右上の角の外側に、大半をはみ出して置く。選んだ箇所のハイライトはその要素に重なる（6.1）", async ({
    browser,
  }) => {
    const page = await openPricing(browser);
    // The demo comment on 申し込みはこちら (design-spec 8), by 加藤.
    const target = page.locator("#cta-standard");
    const pin = page.locator("wild-thread-root").getByRole("button", { name: "加藤のコメント" });
    await expect(pin).toHaveCount(1);
    const [box, at] = await Promise.all([target.boundingBox(), pin.boundingBox()]);
    if (!box || !at) throw new Error("no box");
    const centre = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    expect(centre.x).toBeGreaterThanOrEqual(box.x + box.width - 2);
    expect(centre.y).toBeLessThanOrEqual(box.y + 2);
    const overlap =
      Math.max(0, Math.min(at.x + at.width, box.x + box.width) - Math.max(at.x, box.x)) *
      Math.max(0, Math.min(at.y + at.height, box.y + box.height) - Math.max(at.y, box.y));
    expect(overlap).toBeLessThan((at.width * at.height) / 2);

    // While writing, the chosen element is outlined where it is: 6px out to the sides, 4px above and below
    // (overlay.html).
    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    await page.locator("#price-standard").click();
    const highlight = page.locator("wild-thread-root").locator(".wt-highlight:not(.wt-highlight--hover)");
    await expect(highlight).toBeVisible();
    const [price, outline] = await Promise.all([
      page.locator("#price-standard").boundingBox(),
      highlight.boundingBox(),
    ]);
    if (!price || !outline) throw new Error("no box");
    for (const [a, b] of [
      [outline.x, price.x - 6],
      [outline.y, price.y - 4],
      [outline.x + outline.width, price.x + price.width + 6],
      [outline.y + outline.height, price.y + price.height + 4],
    ] as const) {
      expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    }
    await page.getByRole("button", { name: "キャンセル" }).click();
  });

  test("スマートフォン：「コメントを追加」を選んだタップは、メニューの下にあった箇所を選ばない（6.1、6.10）", async ({
    browser,
  }) => {
    const page = await openPricing(browser, "", undefined, {
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const overlay = page.locator("wild-thread-root");
    await mark(page).tap();
    await page.getByRole("menuitem", { name: "コメントを追加" }).tap();
    await expect(overlay.getByText("コメントする場所をタップ")).toBeVisible();
    // The place tapped next is the one chosen, outlined 6px out to the sides.
    const target = page.locator("#price-standard");
    await target.tap();
    const field = page.getByRole("textbox", { name: "コメント" });
    await expect(field).toBeVisible();
    await expect
      .poll(async () => {
        const [place, outline] = await Promise.all([
          target.boundingBox(),
          overlay.locator(".wt-highlight:not(.wt-highlight--hover)").boundingBox(),
        ]);
        return place && outline && Math.abs(outline.x - (place.x - 6)) <= 1 && Math.abs(outline.y - (place.y - 4)) <= 1;
      })
      .toBe(true);
    await page.getByRole("button", { name: "キャンセル" }).tap();
    await expect(field).toHaveCount(0);
  });

  test("CSP のあるページでも、サーバーを許していれば描き、開き、コメントできる（ADR-008、ADR-009、ADR-011）", async ({
    browser,
  }) => {
    const violations: string[] = [];
    const page = await openPricing(browser, "?csp=server", (opening) =>
      opening.on("console", (message) => {
        if (message.text().includes("Content Security Policy")) violations.push(message.text());
      }),
    );
    await expect(pins(page)).toHaveCount(2);
    // The fonts come from the server under the page's font-src (ADR-009).
    const loaded = (font: string, text: string) =>
      page.evaluate(([f, t]) => document.fonts.load(f, t).then((faces) => faces.length), [font, text] as const);
    expect(await loaded('14px "wt-inter"', "Comment")).toBeGreaterThan(0);
    expect(await loaded('14px "wt-noto-sans-jp"', "コメント")).toBeGreaterThan(0);
    await pins(page).first().click();
    await expect(page.locator("wild-thread-root").getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    // Drawing and opening need nothing the page's CSP refuses.
    expect(violations).toEqual([]);

    // The comment is saved; its screenshot is not, as the page's style-src stops the drawing of it (ADR-011).
    let uploads = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/rpc/thread/uploadScreenshot")) uploads++;
    });
    const gaveUp = page.waitForEvent("console", (m) => m.text().includes("could not save the screenshot"));
    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    await page.getByRole("heading", { name: "シンプルな料金プラン" }).click();
    await page.getByRole("textbox", { name: "コメント" }).fill("CSP のあるページから");
    const created = page.waitForResponse((r) => r.url().endsWith("/rpc/thread/create"));
    await page.getByRole("button", { name: "コメント", exact: true }).click();
    const { json } = (await (await created).json()) as { json: { thread: { id: string } } };
    made.push(json.thread.id);
    await expect(page.locator("wild-thread-root").getByRole("status")).toHaveText("コメントしました");
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決4件");
    await gaveUp;
    expect(uploads).toBe(0);
    // Stopped by the page's style-src, which ADR-011 names as the reason.
    expect(violations.some((v) => v.includes("style-src"))).toBe(true);
  });

  test("サーバーにつながらないときは、印に「!」とメニューに再試行。戻れば再試行で読み込む（6.1）", async ({
    browser,
  }) => {
    const page = await openPricing(browser);
    // Once seen, the page remembers the server and draws while it cannot be reached (02-01, section 2).
    await page.route(`${admin}/rpc/**`, (route) => route.abort("connectionrefused"));
    await page.reload();
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント サーバーに接続できません");
    await expect(page.locator("wild-thread-root").locator(".wt-alert-dot")).toHaveText("!");
    await expect(pins(page)).toHaveCount(0);
    await mark(page).click();
    const menu = page.locator("wild-thread-root").locator(".wt-menu--status");
    await expect(menu.getByText("サーバーに接続できません")).toBeVisible();
    await expect(menu.getByRole("button")).toHaveText(["再試行"]);
    await page.unroute(`${admin}/rpc/**`);
    await menu.getByRole("button", { name: "再試行" }).click();
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    await expect(pins(page)).toHaveCount(2);
  });

  test("画面より高い箇所を選んでも、入力欄は箇所に重ねて画面の中に開く。そのピンは押してもページを動かさず、画面の外からフォーカスすると戻る（6.1、6.10）", async ({
    browser,
  }) => {
    const page = await openPricing(browser);
    await page.setViewportSize({ width: 1280, height: 600 });
    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    // The main column's own padding, left of its sections: a press there picks <main> itself, taller than the screen.
    const main = await page.locator("main").boundingBox();
    if (!main) throw new Error("no main");
    expect(main.height).toBeGreaterThan(600);
    await page.mouse.click(main.x + 6, main.y + 120);
    const field = page.getByRole("textbox", { name: "コメント" });
    await expect(field).toBeFocused();
    const compose = page.locator("wild-thread-root").locator(".wt-window").filter({ has: field });
    const box = await compose.boundingBox();
    if (!box) throw new Error("no window");
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(600);
    await field.fill("ページ全体の余白を見直してください");
    const created = page.waitForResponse((r) => r.url().endsWith("/rpc/thread/create"));
    await page.getByRole("button", { name: "コメント", exact: true }).click();
    const { json } = (await (await created).json()) as { json: { thread: { id: string } } };
    made.push(json.thread.id);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決4件");
    await expect(mark(page)).toBeFocused();

    // Its pin is in view; pressing it must not scroll the page (the press would miss), and the thread opens at once.
    const pin = pins(page).first();
    await expect(pin).toBeInViewport({ ratio: 1 });
    const before = await page.evaluate(() => window.scrollY);
    await pin.click();
    const thread = page.locator("wild-thread-root").getByRole("dialog");
    await expect(thread).toContainText("ページ全体の余白を見直してください");
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    await page.keyboard.press("Escape");
    await expect(thread).toHaveCount(0);

    // Scrolled until <main>'s top is above the screen: its pin goes out of view with the corner. Taken by focus (as
    // Tab would), the page goes back to the place's top and the pin shows.
    // Escape gave the focus back to the pin; it moves to the mark first, so that taking the pin is a move.
    await mark(page).focus();
    await page.evaluate(() => window.scrollBy(0, 300));
    await expect(pin).not.toBeInViewport();
    await pin.focus();
    await expect(pin).toBeInViewport({ ratio: 1 });
  });

  test("ページの右上の端まで広がった箇所でも、入力欄、ピン、スレッドが画面に収まる（6.1、6.2）", async ({
    browser,
  }) => {
    const page = await openPricing(browser);
    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    // Left of the centred header row: the full-width <header> itself, at the page's top and right edges.
    const header = await page.locator("header.host-header").boundingBox();
    if (!header) throw new Error("no header");
    await page.mouse.click(header.x + 6, header.y + header.height / 2);
    const field = page.getByRole("textbox", { name: "コメント" });
    await expect(page.locator("wild-thread-root").locator(".wt-window").filter({ has: field })).toBeInViewport({
      ratio: 1,
    });
    await field.fill("ヘッダーの高さを揃えてください");
    const created = page.waitForResponse((r) => r.url().endsWith("/rpc/thread/create"));
    await page.getByRole("button", { name: "コメント", exact: true }).click();
    const { json } = (await (await created).json()) as { json: { thread: { id: string } } };
    made.push(json.thread.id);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決4件");
    const author = mode === "shared" ? "佐藤" : "加藤";
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    // The new pin is the one on the header's corner: the first in the page's order.
    const pin = pins(page).first();
    await expect(pin).toHaveAttribute("aria-label", `${author}のコメント`);
    await expect(pin).toBeInViewport({ ratio: 1 });
    const at = await pin.boundingBox();
    if (!at) throw new Error("no pin");
    expect(at.x + at.width).toBeLessThanOrEqual(width);
    expect(at.y).toBeGreaterThanOrEqual(0);
    // The thread opens beside the pin on the right edge: on its left, wholly in view.
    await pin.click();
    const thread = page.locator("wild-thread-root").getByRole("dialog");
    await expect(thread).toContainText("ヘッダーの高さを揃えてください");
    await expect(thread).toBeInViewport({ ratio: 1 });
  });

  test("開いている間に箇所が描き直されても動かず、隠れたり消えたりしたら、スレッドは右下の印の上へ移り、入力欄はその場に残る（6.1、6.2）", async ({
    browser,
  }) => {
    const page = await openPricing(browser, "", (page) => {
      // The place is gone in this test only: nothing of it goes into the dev data.
      void page.route("**/rpc/thread/reportAnchors", (route) => route.abort());
    });
    const dialog = page.locator("wild-thread-root").getByRole("dialog");
    /** Changes the table on the page, and says where the open window stood meanwhile, frame by frame. */
    const whileTable = (change: "drawn again" | "hidden" | "shown" | "removed") =>
      page.evaluate(async (change) => {
        const table = document.querySelector("table");
        if (change === "drawn again") table?.replaceWith(table.cloneNode(true));
        else if (change === "removed") table?.remove();
        else if (table) table.style.display = change === "hidden" ? "none" : "";
        const stood = new Set<string>();
        for (const until = performance.now() + 700; performance.now() < until; ) {
          const box = document
            .querySelector("wild-thread-root")
            ?.shadowRoot?.querySelector(".wt-window")
            ?.getBoundingClientRect();
          if (box) stood.add(`${Math.round(box.left)},${Math.round(box.top)}`);
          await new Promise(requestAnimationFrame);
        }
        return [...stood];
      }, change);
    /** Above the mark, its right edge in line with the mark's. */
    const aboveMark = async () => {
      await expect
        .poll(async () => {
          const [win, dock] = await Promise.all([dialog.boundingBox(), mark(page).boundingBox()]);
          if (!win || !dock) return "no window";
          const gap = dock.y - (win.y + win.height);
          return gap > 0 && gap < 24 && Math.abs(win.x + win.width - (dock.x + dock.width)) < 24;
        })
        .toBe(true);
    };

    const pin = pins(page).filter({ hasText: "田" });
    await pin.click();
    await expect(page.getByRole("textbox", { name: "返信" })).toBeFocused();
    expect(await whileTable("drawn again")).toHaveLength(1);
    // It goes there straight, by no other place.
    expect(await whileTable("hidden")).toHaveLength(2);
    await aboveMark();
    await expect(dialog.getByText("対象が見つからない", { exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(mark(page)).toBeFocused();

    await whileTable("shown");
    await pin.click();
    await expect(page.getByRole("textbox", { name: "返信" })).toBeFocused();
    expect(await whileTable("removed")).toHaveLength(2);
    await aboveMark();
    await expect(dialog.getByText("対象が見つからない", { exact: true })).toBeVisible();

    await page.reload();
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    const table = await page.locator("table").boundingBox();
    if (!table) throw new Error("no table");
    await page.mouse.click(table.x + 6, table.y + 2);
    const field = page.getByRole("textbox", { name: "コメント" });
    await field.fill("書きかけ");
    const stood = [
      ...(await whileTable("drawn again")),
      ...(await whileTable("hidden")),
      ...(await whileTable("removed")),
    ];
    expect(new Set(stood).size).toBe(1);
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await expect(field).toHaveValue("書きかけ");
  });
});
