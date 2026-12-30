// The parts in Chromium, inside the shadow root on the fictional site (fixtures/ui-gallery, Step 7). Covers the Kobalte
// issues ADR-006 lists (#817, #822, #768; #813 does not apply: no part animates its closing).
import { expect, type Page, test } from "@playwright/test";
import { settled } from "./settled";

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
    await settled(page);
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

test.describe("一覧のパネル（Shadow DOM の中、design-spec 6.13）", () => {
  test("メニューで開くとパネルにフォーカスが移り、Tab で中を移り、絞り込みは押した状態を示し、Esc で閉じて印に戻る", async ({
    page,
  }) => {
    await page.goto(dock());
    await mark(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "コメントを追加" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "コメント一覧" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("region", { name: "コメント 未解決 3件" })).toBeFocused();
    // Its name follows the filter's count, so the rest finds it by its class.
    const panel = page.locator("wild-thread-root").locator(".wt-panel");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "コメント一覧を新しいタブで開く" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("button", { name: "閉じる" })).toBeFocused();
    await page.keyboard.press("Tab");
    const open = panel.getByRole("button", { name: "未解決", exact: true });
    await expect(open).toBeFocused();
    await expect(page.getByRole("group", { name: "絞り込み" })).toBeVisible();
    await expect(open).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(panel.getByRole("button", { name: "解決済み", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(open).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("region", { name: "コメント 解決済み 1件" })).toBeVisible();
    // Rows are buttons: Enter marks the one whose thread is open.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    const row = panel.locator(".wt-panel-row");
    await expect(row).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(mark(page)).toBeFocused();
  });
});

test.describe("ページ上のウィンドウ（Shadow DOM の中）", () => {
  const openLost = async (page: Page) => {
    await page.goto(dock());
    await mark(page).click();
    await settled(page);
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
    await settled(page);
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

// Kobalte moves focus into a menu from a timer and does not check that the menu is still open (packages/ui/src/menu.tsx).
// Under load that timer ran after Esc had given focus back to the button, which made the test above fail now and then.
// Here focus is put on an item of the closing menu at a fixed point, with focus before it on the button, on an element
// outside the menu, or nowhere.
const lateFocus = [
  ["button", "ボタンに戻る"],
  ["outside", "メニューの外の要素に戻る"],
  ["nothing", "前にどこにもなければ外れる"],
] as const;
for (const [where, url, name] of [
  ["管理画面", "/ui-gallery/admin.html", "エクスポート"],
  ["右下の印（Shadow DOM の中）", "/pricing?ui-gallery=dock", "コメント 未解決3件"],
] as const) {
  for (const [from, outcome] of lateFocus) {
    test(`${where}のメニュー：閉じかけのメニューに入ったフォーカスは、${outcome}`, async ({ page }) => {
      await page.goto(`${hostSite}${url}`);
      const button = page.getByRole("button", { name });
      await expect(button).toBeVisible();
      const result = await page.evaluate(
        async ([name, from]) => {
          const roots: (Document | ShadowRoot)[] = [document];
          for (const el of document.querySelectorAll("*")) if (el.shadowRoot) roots.push(el.shadowRoot);
          const all = (selector: string) => roots.flatMap((r) => [...r.querySelectorAll<HTMLElement>(selector)]);
          const active = () => {
            let a = document.activeElement;
            while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
            return a;
          };
          const settle = async (done: () => boolean) => {
            for (let i = 0; i < 50 && !done(); i++) await Promise.resolve();
            return done();
          };
          const key = (target: Element, k: string) =>
            target.dispatchEvent(
              new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, composed: true }),
            );
          const opener = all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
          if (!opener) return "no button";
          const outside = all("a[href], button").find(
            (e) => e !== opener && !e.closest('[role="menu"]') && e.getClientRects().length > 0,
          );
          if (!outside) return "nothing outside the menu to focus";
          opener.focus();
          key(opener, "Enter");
          await settle(() => all('[role="menu"]').length > 0);
          const menu = all('[role="menu"]')[0];
          if (!menu) return "menu did not open";
          if (active() !== opener) return "focus left the button before Esc";
          if (from === "outside") outside.focus();
          if (from === "nothing") opener.blur();
          key(active() ?? document.body, "Escape");
          if (!(await settle(() => menu.hasAttribute("data-closed")))) return "menu did not close";
          if (!menu.isConnected) return "menu already removed";
          const item = menu.querySelector<HTMLElement>('[role="menuitem"]');
          if (!item) return "no item";
          item.focus();
          const now = active();
          if (now === opener) return "button";
          if (now === outside) return "outside";
          if (!now || now === document.body) return "nothing";
          return `on ${now.getAttribute("role") ?? now.tagName}`;
        },
        [name, from] as const,
      );
      expect(result).toBe(from);
      if (from === "button") {
        // The end state. Without the guard it is the same (Kobalte, or the dock, gives focus back after the item
        // goes); this checks that the guard does not get in the way.
        await expect(page.getByRole("menu")).toHaveCount(0);
        await expect(button).toBeFocused();
      }
    });
  }
}

test("フォントは wild-thread 専用の名前で、サーバーから読み込まれる（ADR-009）", async ({ page }) => {
  await page.goto(`${hostSite}/ui-gallery/auth.html`, { waitUntil: "networkidle" });
  const families = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family))].sort();
  });
  expect(families.map((f) => f.replaceAll('"', ""))).toEqual(["wt-inter", "wt-noto-sans-jp"]);
});
