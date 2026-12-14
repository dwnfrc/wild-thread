// The parts in Chromium, inside the shadow root on the fictional site (fixtures/ui-gallery, Step 7). Covers the Kobalte
// issues ADR-006 lists (#817, #822, #768; #813 does not apply: no part animates its closing).
import { expect, type Page, test } from "@playwright/test";

const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;
const dock = (query = "") => `${hostSite}/pricing?ui-gallery=dock${query}`;
test.use({ locale: "ja-JP" });

const mark = (page: Page) => page.getByRole("button", { name: "コメント 未解決3件" });

test.describe("右下の印とメニュー（Shadow DOM の中）", () => {
  test("キーボードで開くと最初の項目にフォーカスがあり、矢印で移り、Enter で選べる（Kobalte #822）", async ({
    page,
  }) => {
    await page.goto(dock());
    await mark(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "コメントを追加" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "コメント一覧" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("Esc で閉じ、フォーカスは印に戻る", async ({ page }) => {
    await page.goto(dock());
    await mark(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(mark(page)).toBeFocused();
  });

  test("メニューの外を押すと閉じる", async ({ page }) => {
    await page.goto(dock());
    await mark(page).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.mouse.click(300, 300);
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("つながらないとき、開くと再試行にフォーカスが移り、Esc で印に戻る（Kobalte #817）", async ({ page }) => {
    await page.goto(dock("&state=offline"));
    const retry = page.getByRole("button", { name: "再試行" });
    await expect(retry).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(retry).toHaveCount(0);
    await expect(page.getByRole("button", { name: "コメント サーバーに接続できません" })).toBeFocused();
  });

  for (const csp of ["strict", "no-styles"]) {
    test(`ページの CSP がスタイルを絞っても、Shadow DOM の中のスタイルは効く（ADR-018、csp=${csp}）`, async ({
      page,
    }) => {
      await page.goto(dock(`&state=menu&csp=${csp}`));
      await expect(page.getByRole("menuitem", { name: "コメントを追加" })).toBeVisible();
      const size = await mark(page).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [r.width, r.height, innerWidth - r.right, innerHeight - r.bottom];
      });
      expect(size).toEqual([48, 48, 20, 20]);
    });
  }
});

test.describe("ページ上のウィンドウ（Shadow DOM の中）", () => {
  const openLost = async (page: Page) => {
    await page.goto(dock());
    await mark(page).click();
    await page.getByRole("menuitem", { name: /対象が見つからないコメント/ }).click();
    return page.getByRole("dialog", { name: "「年額なら2か月分お得」" });
  };

  test("開くと入力欄にフォーカスが移り、中を押しても閉じず、Esc で閉じて印に戻る（Kobalte #817、ADR-018）", async ({
    page,
  }) => {
    const window = await openLost(page);
    const field = window.getByRole("textbox", { name: "返信" });
    await expect(field).toBeFocused();
    // Above the mark, its right edge on the mark's (design-spec 4.1).
    const [w, m] = await Promise.all([window.boundingBox(), mark(page).boundingBox()]);
    expect((w?.y ?? 0) + (w?.height ?? 0)).toBeLessThanOrEqual(m?.y ?? 0);
    await window.getByText("対象が見つからない").click();
    await expect(window).toBeVisible();
    await field.click();
    await page.keyboard.type("j/k");
    await expect(field).toHaveValue("j/k");
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await expect(mark(page)).toBeFocused();
  });

  test("ウィンドウの外（対象のページ）を押すと閉じる", async ({ page }) => {
    const window = await openLost(page);
    await expect(window).toBeVisible();
    await page.mouse.click(300, 300);
    await expect(window).toHaveCount(0);
  });

  test("ウィンドウの色は OS の設定に従う（:host の all: initial のあとで color-scheme を戻す）", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    const window = await openLost(page);
    expect(await window.evaluate((el) => getComputedStyle(el).colorScheme)).toBe("dark");
    expect(await window.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(29, 32, 37)");
  });
});

test.describe("ページ上のウィンドウと確認のダイアログ（文書の中）", () => {
  test("開くと入力欄にフォーカスが移り、Ctrl+Enter で送り、Esc で閉じて開いたもとに戻る（Kobalte #817）", async ({
    page,
  }) => {
    await page.goto(`${hostSite}/ui-gallery/index.html`);
    const opener = page.locator(".g-row", { hasText: "ウィンドウ" }).getByRole("button");
    await opener.click();
    const field = page.getByRole("dialog").getByRole("textbox", { name: "返信" });
    await expect(field).toBeFocused();
    // Opens beside what opened it (the right of a pin, by default).
    const [openerBox, windowBox] = await Promise.all([opener.boundingBox(), page.getByRole("dialog").boundingBox()]);
    expect(windowBox?.x).toBeGreaterThan((openerBox?.x ?? 0) + (openerBox?.width ?? 0));
    await page.keyboard.type("確認します");
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue("確認します\n");
    await page.keyboard.press("Control+Enter");
    await expect(page.getByTestId("sent")).toHaveText("1");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  // The confirmation is the admin's, which is a document; it never opens inside the page's shadow root.
  test("Trigger なしで開いた確認も、閉じるとフォーカスが開いたもとに戻る（Kobalte #768）", async ({ page }) => {
    await page.goto(`${hostSite}/ui-gallery/index.html`);
    const opener = page.locator(".g-row", { hasText: "ダイアログ" }).getByRole("button", { name: "削除" });
    await opener.click();
    const dialog = page.getByRole("alertdialog", { name: "このコメントと返信を削除しますか？" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "キャンセル" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
});

test("管理画面のメニュー：キーボードで開いてすぐ Esc で閉じても、フォーカスはボタンに戻る", async ({ page }) => {
  await page.goto(`${hostSite}/ui-gallery/admin.html`);
  const button = page.getByRole("button", { name: "エクスポート" });
  for (let i = 0; i < 3; i++) {
    await button.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menu").waitFor();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(button).toBeFocused();
  }
});

test("フォントは wild-thread 専用の名前で、サーバーから読み込まれる（ADR-009）", async ({ page }) => {
  await page.goto(`${hostSite}/ui-gallery/auth.html`, { waitUntil: "networkidle" });
  const families = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family))].sort();
  });
  expect(families.map((f) => f.replaceAll('"', ""))).toEqual(["wt-inter", "wt-noto-sans-jp"]);
});
