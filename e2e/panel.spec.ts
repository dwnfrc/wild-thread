// The comment list on the page (design-spec 6.13) on the fictional site. As e2e/overlay.spec.ts, the tests run against
// the dev server in whichever mode it was started (make dev, make dev-local) and remove the comments they make.
import { type APIRequestContext, type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { sessionOf } from "./sessions";
import { settled } from "./settled";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;
test.use({ locale: "ja-JP", timezoneId: "Asia/Tokyo" });

async function modeOf(request: APIRequestContext): Promise<"shared" | "local"> {
  const res = await request.post(`${admin}/rpc/site/check`, { data: {}, headers: { origin: hostSite } });
  return ((await res.json()) as { json: { mode: "shared" | "local" } }).json.mode;
}

/** Nothing may leave this PC: the demo's site URLs include real hosting domains (https://*-myteam.vercel.app). */
async function stayLocal(context: BrowserContext) {
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
}

const root = (page: Page) => page.locator("wild-thread-root");
const mark = (page: Page) => root(page).locator(".wt-mark-button");
const panel = (page: Page) => root(page).locator(".wt-panel");
const rows = (page: Page) => root(page).locator(".wt-panel-row");
const rowTexts = (page: Page) => root(page).locator(".wt-panel-row__text");
const dialog = (page: Page) => root(page).getByRole("dialog");
const chip = (page: Page, name: string) => panel(page).getByRole("button", { name, exact: true });

async function box(locator: ReturnType<Page["locator"]>) {
  const b = await locator.boundingBox();
  if (!b) throw new Error("no box");
  return b;
}

type Saved = Awaited<ReturnType<BrowserContext["storageState"]>>;

test.describe("一覧のパネル（design-spec 6.13）", () => {
  let mode: "shared" | "local";
  /** 佐藤's session (the admin's cookie and the page's token), as in e2e/overlay.spec.ts. */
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
  test.afterEach(async ({ browser }) => {
    const ids = made.splice(0);
    if (ids.length === 0) return;
    const context = await browser.newContext({ locale: "ja-JP", storageState: sessionOf("owner") });
    await stayLocal(context);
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
    await context.close();
  });

  /** A page of the site with 佐藤's saved session (shared) or as it is (local), its comments loaded. */
  async function openPage(
    browser: Browser,
    path = "/pricing",
    viewport = { width: 1280, height: 800 },
    hasTouch = viewport.width < 768,
  ): Promise<{ page: Page; context: BrowserContext }> {
    const context = await browser.newContext({
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
      storageState: member,
      viewport,
      isMobile: viewport.width < 768,
      hasTouch,
    });
    await stayLocal(context);
    const page = await context.newPage();
    await page.goto(`${hostSite}${path}`);
    await expect(mark(page)).toHaveAttribute("aria-label", path === "/" ? "コメント 未解決1件" : "コメント 未解決3件");
    return { page, context };
  }

  /** Someone's comments on /pricing, added through the API while the page is open: the panel asks for them. */
  async function addComments(page: Page, comments: { anchor: Record<string, unknown>; body: string }[]) {
    const ids = await page.evaluate(
      async ({ server, comments }) => {
        const token = JSON.parse(localStorage.getItem(`wild-thread:${server}`) ?? "{}").token?.value;
        const ids: string[] = [];
        for (const { anchor, body } of comments) {
          const json = {
            pagePath: "/pricing",
            pageOrigin: location.origin,
            anchor: { version: 1, prefix: null, suffix: null, ...anchor },
            pageVersion: null,
            body,
          };
          const res = await fetch(`${server}/rpc/thread/create`, {
            method: "POST",
            headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ json }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
          ids.push(((await res.json()) as { json: { thread: { id: string } } }).json.thread.id);
        }
        return ids;
      },
      { server: admin, comments },
    );
    made.push(...ids);
  }

  async function openPanel(page: Page) {
    await mark(page).click();
    await root(page).getByRole("menuitem", { name: "コメント一覧" }).click();
    await expect(panel(page)).toBeVisible();
    await expect(panel(page)).not.toHaveAttribute("aria-busy", "true");
  }

  test("メニューの「コメント一覧」で開き、未解決を上から順に。絞り込み、行から開くスレッド、×（6.13）", async ({
    browser,
  }) => {
    const { page } = await openPage(browser);
    const asked = page.waitForRequest((r) => r.url().endsWith("/rpc/thread/listForPage"));
    await openPanel(page);
    // Opening it asks for the pins and the count again, as opening the page does.
    await asked;
    await expect(root(page).getByRole("region", { name: "コメント 未解決 3件" })).toBeFocused();
    // 申し込みはこちら is above the table; the comment whose target is gone is last, with its tag.
    await expect(rowTexts(page)).toHaveText([
      "ボタンの文言をもう少し具体的にしたいです。何が始まるのかが分からない。",
      "The yearly plan price looks wrong.",
      "割引は2か月分ではなく1か月分です",
    ]);
    await expect(rows(page).nth(2).getByText("対象が見つからない")).toBeVisible();

    await chip(page, "解決済み").click();
    await expect(panel(page)).toContainText("該当するコメントはありません");
    await expect(chip(page, "解決済み")).toHaveAttribute("aria-pressed", "true");
    await chip(page, "すべて").click();
    await expect(rows(page)).toHaveCount(3);
    await chip(page, "未解決").click();

    // The table reaches under the panel: its pin stops left of the panel, and the thread opens left of the pin.
    const tableRow = rows(page).filter({ hasText: "The yearly plan price looks wrong." });
    await tableRow.click();
    await expect(panel(page)).toBeVisible();
    await expect(dialog(page)).toContainText("The yearly plan price looks wrong.");
    await expect(tableRow).toHaveAttribute("aria-current", "true");
    const pin = root(page).getByRole("button", { name: "田中のコメント" });
    await expect(pin).toHaveAttribute("aria-expanded", "true");
    const edge = (await box(panel(page))).x;
    const [pinBox, threadBox] = await Promise.all([box(pin), box(dialog(page))]);
    expect(pinBox.x + pinBox.width).toBeLessThanOrEqual(edge);
    expect(threadBox.x + threadBox.width).toBeLessThanOrEqual(edge);
    await expect(dialog(page)).toBeInViewport({ ratio: 1 });
    await expect(dialog(page).locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(tableRow).toBeFocused();
    await expect(tableRow).not.toHaveAttribute("aria-current", "true");

    // × closes the thread with the panel, and focus goes to the mark.
    await chip(page, "すべて").click();
    await tableRow.click();
    await expect(dialog(page)).toBeVisible();
    await panel(page).getByRole("button", { name: "閉じる" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(dialog(page)).toHaveCount(0);
    await expect(mark(page)).toBeFocused();
    // The filter chosen is kept until the page loads again.
    await openPanel(page);
    await expect(chip(page, "すべて")).toHaveAttribute("aria-pressed", "true");
  });

  test("対象が見つからない行と、メニューの「対象が見つからないコメント」は、パネルの左に印と下をそろえて開く", async ({
    browser,
  }) => {
    const { page } = await openPage(browser);
    await openPanel(page);
    const lostRow = rows(page).filter({ hasText: "割引は2か月分ではなく1か月分です" });
    await lostRow.click();
    await expect(dialog(page).getByText("対象が見つからない", { exact: true })).toBeVisible();
    await expect(dialog(page).getByRole("img", { name: "コメントしたときの画面" })).toBeVisible();
    // From a row, the next comment is chosen in the list: no 前へ／次へ.
    await expect(dialog(page).getByRole("button", { name: "次へ" })).toHaveCount(0);
    const [side, dock] = await Promise.all([box(panel(page)), box(mark(page))]);
    // Once the window has moved up for the picture it now holds.
    await expect
      .poll(async () => {
        const win = await box(dialog(page));
        const off = [win.x + win.width - (side.x - 16), win.y + win.height - (dock.y + dock.height)];
        return off.every((px) => Math.abs(px) <= 1);
      })
      .toBe(true);
    await expect(lostRow).toBeVisible();
    await expect(dialog(page).locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(lostRow).toBeFocused();

    await mark(page).click();
    await root(page).getByRole("menuitem", { name: "対象が見つからないコメント 1件" }).click();
    await expect(dialog(page).getByText("「年額なら2か月分お得」")).toBeVisible();
    const again = await box(dialog(page));
    expect(again.x + again.width).toBeLessThanOrEqual(side.x);
  });

  test("指で、行、次の行、印のメニュー、「対象が見つからないコメント」と続けて押しても、スレッドは1つだけ開く（6.2、6.13）", async ({
    browser,
  }) => {
    const { page } = await openPage(browser, "/pricing", { width: 1024, height: 768 }, true);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mark(page).tap();
    await root(page).getByRole("menuitem", { name: "コメント一覧" }).tap();
    await expect(rows(page)).toHaveCount(3);
    await rows(page).nth(0).tap();
    await expect(dialog(page)).toContainText("ボタンの文言をもう少し具体的にしたいです。");
    await rows(page).nth(1).tap();
    await expect(dialog(page)).toContainText("The yearly plan price looks wrong.");
    await expect(rows(page).nth(1)).toHaveAttribute("aria-current", "true");
    await mark(page).tap();
    const lost = root(page).getByRole("menuitem", { name: "対象が見つからないコメント 1件" });
    await expect(lost).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    await lost.tap();
    await expect(dialog(page)).toContainText("割引は2か月分ではなく1か月分です");
    await expect(rows(page).nth(2)).toHaveAttribute("aria-current", "true");
    expect(errors).toEqual([]);
  });

  test("キーボードでも同じ。項目を選んだ Enter と Space は、ページにも、開いた入力欄にも届かない（6.10）", async ({
    browser,
  }) => {
    const { page } = await openPage(browser, "/pricing", { width: 1280, height: 600 });
    await openPanel(page);
    const reply = dialog(page).getByRole("textbox", { name: "返信" });
    await rows(page).nth(0).focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText("ボタンの文言をもう少し具体的にしたいです。");
    await expect(reply).toBeFocused();
    await rows(page).nth(1).focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText("The yearly plan price looks wrong.");
    await expect(reply).toBeFocused();
    for (const key of ["Enter", "Space"]) {
      await settled(page);
      await mark(page).focus();
      await page.keyboard.press(key);
      await expect(root(page).getByRole("menuitem", { name: "コメントを追加" })).toBeFocused();
      await expect(dialog(page)).toHaveCount(0);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.keyboard.press("End");
      await expect(root(page).getByRole("menuitem", { name: "対象が見つからないコメント 1件" })).toBeFocused();
      await page.keyboard.press(key);
      await expect(dialog(page)).toContainText("割引は2か月分ではなく1か月分です");
      await expect(reply).toBeFocused();
      await expect(reply).toHaveValue("");
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    }
  });

  test("パネルを開いたままコメントを追加できる。パネルは選べず、投稿すると行が増え、返信と解決が行に出る", async ({
    browser,
  }) => {
    const { page } = await openPage(browser);
    await openPanel(page);
    await mark(page).click();
    await root(page).getByRole("menuitem", { name: "コメントを追加" }).click();
    await expect(page.getByText("コメントする場所をクリック")).toBeVisible();
    // The panel is wild-thread's own: a press there picks nothing, and its filter still works.
    await chip(page, "すべて").click();
    await expect(chip(page, "すべて")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("textbox", { name: "コメント" })).toHaveCount(0);
    await chip(page, "未解決").click();

    await page.getByRole("heading", { name: "シンプルな料金プラン" }).click();
    const field = page.getByRole("textbox", { name: "コメント" });
    await expect(field).toBeFocused();
    // While the field is open, a row opens nothing.
    await expect(rows(page).first()).toHaveAttribute("aria-disabled", "true");
    // Playwright does not press what says it is disabled; the press is sent as a person's would be.
    await rows(page).first().dispatchEvent("click");
    await expect(dialog(page)).toHaveCount(1);
    await field.fill("見出しを短くしてください");
    const created = page.waitForResponse((r) => r.url().endsWith("/rpc/thread/create"));
    await page.getByRole("button", { name: "コメント", exact: true }).click();
    const { json } = (await (await created).json()) as { json: { thread: { id: string } } };
    made.push(json.thread.id);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決4件");
    // The heading is the highest on the page: its row comes first.
    await expect(rowTexts(page)).toHaveText([
      "見出しを短くしてください",
      "ボタンの文言をもう少し具体的にしたいです。何が始まるのかが分からない。",
      "The yearly plan price looks wrong.",
      "割引は2か月分ではなく1か月分です",
    ]);
    await expect(panel(page)).toContainText("未解決 4件");

    const mine = rows(page).first();
    await expect(mine).toContainText("返信 0");
    await mine.click();
    const reply = page.getByRole("textbox", { name: "返信" });
    await reply.fill("短くします");
    await page.getByRole("button", { name: "返信", exact: true }).click();
    await expect(mine).toContainText("返信 1");

    // Resolved, it leaves 「未解決」 and focus goes to the next row; in 「すべて」 it shows as 解決済み.
    await page.getByRole("button", { name: "解決", exact: true }).click();
    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).first()).toBeFocused();
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    await chip(page, "すべて").click();
    const resolvedRow = rows(page).filter({ hasText: "見出しを短くしてください" });
    await expect(resolvedRow).toContainText("解決済み");
    await expect(panel(page)).toContainText("未解決 3件、解決済み 1件");
  });

  test("解決済みは「すべて」でページの順に並び、位置を復元できないものは最後。行から開くと輪付きのピンか、パネルの左に", async ({
    browser,
  }) => {
    const { page } = await openPage(browser, "/");
    await openPanel(page);
    await chip(page, "すべて").click();
    await expect(rowTexts(page)).toHaveText(["見出しの上の余白が狭い", "4つでは？", "リンク切れ"]);
    await expect(panel(page)).toContainText("未解決 1件、解決済み 2件");
    await expect(rows(page).nth(2).getByText("対象が見つからない")).toHaveCount(0);

    await rows(page).nth(1).click();
    await expect(dialog(page).locator(".wt-resolved-note")).toContainText("解決済み");
    await expect(root(page).getByRole("button", { name: "田中のコメント" })).toHaveAttribute("aria-expanded", "true");
    await expect(dialog(page).locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(root(page).getByRole("button", { name: "田中のコメント" })).toHaveCount(0);
    await expect(rows(page).nth(1)).toBeFocused();

    await rows(page).nth(2).click();
    await expect(dialog(page).getByText("対象が見つからない", { exact: true })).toBeVisible();
    const [win, side] = await Promise.all([box(dialog(page)), box(panel(page))]);
    expect(win.x + win.width).toBeLessThanOrEqual(side.x);
  });

  test("解決済みの行を読み込めなかったら、パネルの左に知らせ、再試行でピンのそばに開く", async ({ browser }) => {
    const { page } = await openPage(browser, "/");
    await openPanel(page);
    await chip(page, "すべて").click();
    await page.route("**/rpc/thread/get", (route) => route.abort());
    const row = rows(page).filter({ hasText: "4つでは？" });
    await row.click();
    await expect(dialog(page)).toContainText("読み込めませんでした");
    await page.unroute("**/rpc/thread/get");
    await dialog(page).getByRole("button", { name: "再試行" }).click();
    await expect(dialog(page).locator(".wt-resolved-note")).toContainText("解決済み");
    await expect(root(page).getByRole("button", { name: "田中のコメント" })).toHaveAttribute("aria-expanded", "true");
    await expect(dialog(page).locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
  });

  test("並びはスクロールに左右されない。長い文の中の箇所は見えるところまで動かし、隠れた箇所はパネルの左に開く", async ({
    browser,
  }) => {
    const { page } = await openPage(browser);
    // A header that stays at the top, a link hidden as in a closed menu, and terms in one element taller than the screen.
    await page.addStyleTag({
      content: `.host-header { position: sticky; top: 0; background: #fff; }
        .host-nav a[href="#"] { display: none; }
        #terms { white-space: pre-wrap; }`,
    });
    await page.evaluate(() => {
      const terms = document.createElement("div");
      terms.id = "terms";
      terms.textContent = Array.from({ length: 200 }, (_, i) => `第${i + 1}条 規約の本文`).join("\n");
      document.querySelector("main")?.append(terms);
    });
    await addComments(page, [
      { anchor: { kind: "element", selector: "header .host-login", text: "ログイン" }, body: "ログインを目立たせる" },
      { anchor: { kind: "element", selector: '.host-nav a[href="#"]', text: "会社概要" }, body: "会社概要は最後に" },
      { anchor: { kind: "text", selector: "#terms", text: "第150条 規約の本文" }, body: "言い回しを直す" },
    ]);
    await page.evaluate(() => window.scrollTo(0, 2500));
    await openPanel(page);
    // The header's two come first though the page is scrolled; the terms come last of what is found.
    await expect(rows(page)).toHaveCount(6);
    const texts = await rowTexts(page).allTextContents();
    expect(texts.slice(0, 2).sort()).toEqual(["ログインを目立たせる", "会社概要は最後に"].sort());
    expect(texts.slice(2)).toEqual([
      "ボタンの文言をもう少し具体的にしたいです。何が始まるのかが分からない。",
      "The yearly plan price looks wrong.",
      "言い回しを直す",
      "割引は2か月分ではなく1か月分です",
    ]);

    const openPin = root(page).locator('.wt-pin[aria-expanded="true"]');
    await rows(page).filter({ hasText: "言い回しを直す" }).click();
    await expect(dialog(page)).toContainText("言い回しを直す");
    await expect(openPin).toBeInViewport({ ratio: 1 });
    await expect(dialog(page)).toBeInViewport({ ratio: 1 });

    // Found, but hidden: no pin to open beside, and no 「対象が見つからない」 either.
    await rows(page).filter({ hasText: "会社概要は最後に" }).click();
    await expect(dialog(page)).toContainText("会社概要は最後に");
    await expect(dialog(page).getByText("対象が見つからない")).toHaveCount(0);
    await expect(openPin).toHaveCount(1);
    await expect(openPin).toBeHidden();
    const [win, side] = await Promise.all([box(dialog(page)), box(panel(page))]);
    expect(Math.abs(win.x + win.width - (side.x - 16))).toBeLessThanOrEqual(1);
  });

  test("パネルの再試行をキーボードで押しても、別のタブから戻っても、書きかけの返信を残す。ページへ移ると閉じる（6.2）", async ({
    browser,
  }) => {
    const { page } = await openPage(browser);
    await page.route("**/rpc/thread/list", (route) => route.abort());
    await openPanel(page);
    await root(page).locator(".wt-pin").first().click();
    const field = dialog(page).getByRole("textbox", { name: "返信" });
    await field.fill("書きかけ");
    await page.unroute("**/rpc/thread/list");
    await panel(page).getByRole("button", { name: "再試行" }).press("Enter");
    await expect(rows(page)).toHaveCount(3);
    await expect(panel(page)).toBeFocused();
    await expect(field).toHaveValue("書きかけ");

    // Playwright keeps every page focused. In a tab left and come back to, focus goes nowhere and returns like this.
    await chip(page, "すべて").focus();
    await chip(page, "すべて").evaluate(async (el: HTMLElement) => {
      el.blur();
      el.focus();
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await expect(chip(page, "すべて")).toBeFocused();
    await expect(field).toHaveValue("書きかけ");
    await page.getByRole("link", { name: "Acme Notes" }).focus();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Acme Notes" })).toBeFocused();
  });

  test("タブレットで、パネルの再試行を指で押すと、外を押したときと同じくスレッドが閉じる（6.2）", async ({
    browser,
  }) => {
    const { page } = await openPage(browser, "/pricing", { width: 1024, height: 768 }, true);
    await page.route("**/rpc/thread/list", (route) => route.abort());
    await openPanel(page);
    await root(page).locator(".wt-pin").first().tap();
    await expect(dialog(page)).toHaveCount(1);
    await page.unroute("**/rpc/thread/list");
    await panel(page).getByRole("button", { name: "再試行" }).tap();
    await expect(rows(page)).toHaveCount(3);
    await expect(dialog(page)).toHaveCount(0);
    await expect(panel(page)).toBeFocused();
  });

  test("描き直されたテキストのピンも置き直す。隠れてまた見えた箇所は、行を押すとピンのそばに戻り、ピンを押すと閉じる（6.2、6.6）", async ({
    browser,
  }) => {
    const { page } = await openPage(browser);
    await addComments(page, [
      {
        anchor: { kind: "text", selector: "main p", text: "プランはいつでも変更できます。" },
        body: "「いつでも」を強調する",
      },
    ]);
    await openPanel(page);
    const row = rows(page).filter({ hasText: "「いつでも」を強調する" });
    const pin = root(page).locator('.wt-pin[aria-expanded="true"]');
    const field = page.getByRole("textbox", { name: "返信" });
    /** How far the window stands to the right of the pin. */
    const beside = async () => Math.round((await box(dialog(page))).x - (await box(pin)).x);
    const styled = (style: string) =>
      page.locator("main p").evaluate((el: HTMLElement, style) => {
        el.style.cssText = style;
      }, style);

    await row.click();
    await field.fill("書きかけ");
    await expect(pin).toBeInViewport({ ratio: 1 });
    const [first, gap] = [await box(pin), await beside()];
    await page.locator("main p").evaluate((el: HTMLElement) => {
      const next = el.cloneNode(true) as HTMLElement;
      next.style.cssText = "position: relative; top: 60px";
      el.replaceWith(next);
    });
    await expect.poll(async () => (await pin.boundingBox())?.y).toBe(first.y + 60);

    await styled("display: none");
    await expect(pin).toBeHidden();
    await styled("margin-top: 2000px");
    await expect(pin).not.toBeInViewport();
    await row.click();
    await expect(pin).toBeInViewport({ ratio: 1 });
    await expect.poll(beside).toBe(gap);
    await expect(field).toHaveValue("書きかけ");
    await expect(field).toBeFocused();

    await styled("display: none");
    await expect(pin).toBeHidden();
    await styled("");
    await pin.click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(row).toBeFocused();
  });

  test("書きかけのコメントがあるときの Esc：パネルの中ならパネルだけを閉じる", async ({ browser }) => {
    const { page } = await openPage(browser);
    await openPanel(page);
    await mark(page).click();
    await root(page).getByRole("menuitem", { name: "コメントを追加" }).click();
    await page.getByRole("heading", { name: "シンプルな料金プラン" }).click();
    const field = page.getByRole("textbox", { name: "コメント" });
    await field.fill("書きかけ");
    await chip(page, "すべて").click();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(field).toHaveValue("書きかけ");
    await field.press("Escape");
    await expect(field).toHaveCount(0);
  });

  test("パネルの矢印は、管理画面のコメント一覧を、このページのパスとオリジンを付けて新しいタブで開く", async ({
    browser,
  }) => {
    const { page, context } = await openPage(browser);
    await openPanel(page);
    const link = panel(page).getByRole("link", { name: "コメント一覧を新しいタブで開く" });
    await expect(link).toHaveAttribute(
      "href",
      `${admin}/comments?page=%2Fpricing&from=${encodeURIComponent(hostSite)}`,
    );
    const [tab] = await Promise.all([context.waitForEvent("page"), link.click()]);
    await tab.waitForLoadState();
    // Filtered to this page, and opening in this page's environment (design-spec 6.3).
    await expect(tab.locator(".wt-row")).toHaveCount(3);
    await expect(tab.locator(".wt-select--chip .wt-select__value")).toHaveText("/pricing");
    await expect(tab.locator(".wt-select--field .wt-select__value")).toHaveText(new URL(hostSite).host);
  });

  test("SPA の画面遷移で、新しいパスの一覧に変わる。絞り込みはそのまま", async ({ browser }) => {
    const { page } = await openPage(browser);
    await openPanel(page);
    await chip(page, "すべて").click();
    await expect(rows(page)).toHaveCount(3);
    await rows(page).first().click();
    await expect(dialog(page).getByRole("textbox", { name: "返信" })).toBeFocused();
    const asked = page.waitForRequest((r) => r.url().endsWith("/rpc/thread/listForPage"));
    await page.evaluate(() => history.pushState(null, "", "/"));
    // The page's own list is asked for again for the new path, as for the pins (design-spec 6.1).
    expect(((await asked).postDataJSON() as { json: { pagePath: string } }).json.pagePath).toBe("/");
    // The pricing page's own content stays, so the top page's places are not found; the rows are the top page's.
    await expect(rowTexts(page)).toHaveText(["見出しの上の余白が狭い", "4つでは？", "リンク切れ"]);
    await expect(chip(page, "すべて")).toHaveAttribute("aria-pressed", "true");
    // The thread belonged to the page before; its focus goes to the panel it was opened from.
    await expect(dialog(page)).toHaveCount(0);
    await expect(panel(page)).toBeFocused();
  });

  test("開いたときにログインが切れていたら、パネルを閉じて未ログインにする", async ({ browser }) => {
    test.skip(mode === "local", "the local mode has no sign-in");
    const { page } = await openPage(browser);
    await page.evaluate((server) => {
      const key = `wild-thread:${server}`;
      const saved = JSON.parse(localStorage.getItem(key) ?? "{}") as { token?: { value: string } };
      if (!saved.token) throw new Error("no token kept for the page");
      saved.token.value = "no-longer-valid";
      localStorage.setItem(key, JSON.stringify(saved));
    }, admin);
    await mark(page).click();
    await root(page).getByRole("menuitem", { name: "コメント一覧" }).click();
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント");
    await expect(panel(page)).toHaveCount(0);
    await expect(mark(page)).toBeFocused();
    await mark(page).click();
    await expect(root(page).getByRole("menuitem", { name: "ログイン" })).toBeVisible();
  });

  test("スマートフォン：下から開き、印を隠す。行を押すと一覧を閉じてスレッドを開き、閉じると一覧に戻る", async ({
    browser,
  }) => {
    const { page } = await openPage(browser, "/pricing", { width: 390, height: 844 });
    await openPanel(page);
    const sheet = await box(panel(page));
    expect(sheet.x).toBe(0);
    expect(sheet.width).toBe(390);
    expect(sheet.y + sheet.height).toBeCloseTo(844, 0);
    await expect(mark(page)).toBeHidden();

    const tableRow = rows(page).filter({ hasText: "The yearly plan price looks wrong." });
    await tableRow.click();
    await expect(dialog(page)).toContainText("The yearly plan price looks wrong.");
    await expect(panel(page)).toBeHidden();
    // The place shows above the thread that opened from the bottom, once the page has scrolled.
    await expect
      .poll(async () => {
        const [place, thread] = await Promise.all([box(page.locator("#plan-table")), box(dialog(page))]);
        return place.y >= 0 && place.y < thread.y;
      })
      .toBe(true);
    await dialog(page).getByRole("button", { name: "閉じる" }).click();
    await expect(panel(page)).toBeVisible();
    await expect(tableRow).toBeFocused();
  });

  test("スマートフォンで一覧を開いたままピンを押すと、箇所はスレッドより上に見え、閉じると一覧とピンに戻る", async ({
    browser,
  }) => {
    const { page } = await openPage(browser, "/pricing", { width: 390, height: 844 });
    await openPanel(page);
    // No rows: a short list, which leaves room for a pin that the thread will cover.
    await chip(page, "解決済み").click();
    await expect(panel(page)).toContainText("該当するコメントはありません");
    const target = page.locator("#cta-standard");
    await target.evaluate((el) => window.scrollBy({ top: el.getBoundingClientRect().top - 560, behavior: "instant" }));
    const pin = root(page).getByRole("button", { name: "加藤のコメント" });
    await expect(pin).toBeInViewport({ ratio: 1 });
    await pin.click();
    await expect(dialog(page)).toContainText("ボタンの文言をもう少し具体的にしたいです。");
    await expect(panel(page)).toBeHidden();
    await expect
      .poll(async () => {
        const [place, thread] = await Promise.all([box(target), box(dialog(page))]);
        return place.y >= 0 && place.y + 26 <= thread.y;
      })
      .toBe(true);
    await dialog(page).getByRole("button", { name: "閉じる" }).click();
    await expect(panel(page)).toBeVisible();
    await expect(pin).toBeFocused();
  });

  test("開いたまま画面の幅が 768px をまたぐと、その幅の形に変わる", async ({ browser }) => {
    const { page } = await openPage(browser);
    await openPanel(page);
    const tablePin = root(page).getByRole("button", { name: "田中のコメント" });
    const side = await box(panel(page));
    await expect.poll(async () => (await box(tablePin)).x + 26).toBeLessThanOrEqual(side.x);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => (await box(panel(page))).x).toBe(0);
    expect((await box(panel(page))).width).toBe(390);
    await expect(mark(page)).toBeHidden();
    await expect(rows(page)).toHaveCount(3);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(async () => (await box(panel(page))).x).toBe(side.x);
    await expect(mark(page)).toBeVisible();
    await expect.poll(async () => (await box(tablePin)).x + 26).toBeLessThanOrEqual(side.x);
  });

  test("タブレットの最小の幅（768px）でも、対象が見つからないスレッドはパネルの左に収まる", async ({ browser }) => {
    const { page } = await openPage(browser, "/pricing", { width: 768, height: 1024 });
    await openPanel(page);
    await rows(page).filter({ hasText: "割引は2か月分ではなく1か月分です" }).click();
    await expect(dialog(page)).toBeInViewport({ ratio: 1 });
    const [win, side] = await Promise.all([box(dialog(page)), box(panel(page))]);
    expect(win.x).toBeGreaterThanOrEqual(0);
    expect(win.x + win.width).toBeLessThanOrEqual(side.x);
  });
});
