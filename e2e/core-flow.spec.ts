// The acceptance suite: one round of review (design-spec 2.2), written as the people in it see the screens. A reviewer
// comments on a page, the owner checks it in the comment list, exports, opens it on the page, replies and resolves.
// It runs against the dev server in either mode (make dev, make dev-local): the shared mode signs in, the local mode
// has no sign-in. The comment it makes is deleted at the end, as the dev server holds the dev data.
import { readFile } from "node:fs/promises";
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { sessionOf } from "./sessions";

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

test("レビューの一周：ログイン → コメント → 一覧で確かめる → エクスポート → ページで開いて返信 → 解決（design-spec 2.2）", async ({
  browser,
  request,
}) => {
  const mode = await modeOf(request);
  const body = "見出しをもう少し短くできませんか";
  const context = (storageState?: string): Promise<BrowserContext> =>
    browser.newContext({
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
      viewport: { width: 1280, height: 860 },
      storageState,
    });
  // The owner (加藤): in the shared mode signed in on the admin before the run (e2e/sessions.ts).
  const ownerContext = await context(mode === "shared" ? sessionOf("owner") : undefined);
  await stayLocal(ownerContext);
  const list = await ownerContext.newPage();
  // The thread's ID only to delete it afterwards, as the dev server holds the dev data.
  let threadId = "";

  try {
    // The reviewer (in the shared mode 佐藤, a member) opens the page and signs in from its menu.
    const reviewer = await context();
    await stayLocal(reviewer);
    const page = await reviewer.newPage();
    await page.goto(`${hostSite}/pricing`);
    if (mode === "shared") {
      await expect(mark(page)).toHaveAttribute("aria-label", "コメント");
      await expect(pins(page)).toHaveCount(0);
      await mark(page).click();
      await page.getByRole("menuitem", { name: "ログイン" }).click();
      await page.getByLabel("メールアドレス").fill("sato@example.com");
      await page.getByLabel("パスワード").fill(password);
      await page.getByRole("button", { name: "ログイン" }).click();
      await page.waitForURL(`${hostSite}/pricing`);
    }
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    await expect(pins(page)).toHaveCount(2);

    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    await page.getByRole("heading", { name: "シンプルな料金プラン" }).click();
    await page.getByRole("textbox", { name: "コメント" }).fill(body);
    const created = page.waitForResponse((r) => r.url().endsWith("/rpc/thread/create"));
    await page.getByRole("button", { name: "コメント", exact: true }).click();
    threadId = ((await (await created).json()) as { json: { thread: { id: string } } }).json.thread.id;
    await expect(page.locator("wild-thread-root").getByRole("status")).toHaveText("コメントしました");
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決4件");
    await expect(pins(page)).toHaveCount(3);
    await reviewer.close();

    // The owner checks the open comments in the list: this one is among them, with the place it is on.
    await list.goto(`${admin}/comments`);
    await expect(list.getByText("未解決 5件", { exact: true })).toBeVisible();
    const row = list.getByRole("link").filter({ hasText: body });
    await expect(row).toContainText(mode === "shared" ? "佐藤" : "加藤");
    await row.click();
    const detail = list.getByRole("region", { name: "/pricing" });
    await expect(detail).toContainText("シンプルな料金プラン");
    await expect(detail).toContainText(body);

    // エクスポート: the open comments as Markdown, this one among them.
    await list.getByRole("button", { name: "エクスポート" }).click();
    const [markdown] = await Promise.all([
      list.waitForEvent("download"),
      list.getByRole("menuitem", { name: "Markdown をダウンロード" }).click(),
    ]);
    const exported = await readFile(await markdown.path(), "utf8");
    expect(exported).toContain("## /pricing");
    expect(exported).toContain(body);

    // ページで開く, on the fictional site chosen as the 開く環境: the page opens with this comment open.
    const site = new URL(hostSite).host;
    const environment = list.getByRole("button", { name: /^開く環境/ });
    if (!(await environment.textContent())?.includes(site)) {
      await environment.click();
      await list.getByRole("option", { name: site }).click();
    }
    await expect(environment).toContainText(site);
    const [tab] = await Promise.all([
      ownerContext.waitForEvent("page"),
      detail.getByRole("button", { name: /ページで開く/ }).click(),
    ]);
    await tab.waitForURL(`${hostSite}/pricing`);
    const window = tab.locator("wild-thread-root").getByRole("dialog");
    await expect(window).toContainText(body);
    await expect(mark(tab)).toHaveAttribute("aria-label", "コメント 未解決4件");

    // 返信 → 解決: the pin leaves the page and the count goes back.
    await tab.getByRole("textbox", { name: "返信" }).fill("短くしました");
    await tab.getByRole("button", { name: "返信", exact: true }).click();
    await expect(window).toContainText("短くしました");
    await tab.getByRole("button", { name: "解決", exact: true }).click();
    await expect(mark(tab)).toHaveAttribute("aria-label", "コメント 未解決3件");
    await expect(pins(tab)).toHaveCount(2);

    // In the list it has left 未解決 and shows under 解決済み, with who resolved it and when.
    await list.reload();
    await expect(list.getByText("未解決 4件", { exact: true })).toBeVisible();
    await expect(list.getByRole("link").filter({ hasText: body })).toHaveCount(0);
    await list.getByRole("button", { name: "解決済み", exact: true }).click();
    await list.getByRole("link").filter({ hasText: body }).click();
    const resolved = list.getByRole("region", { name: "/pricing" });
    await expect(resolved).toContainText("解決済み");
    await expect(resolved).toContainText(/加藤が \d{2}\/\d{2} に解決/);
    await expect(resolved).toContainText("短くしました");
  } finally {
    if (threadId) {
      if (list.url() === "about:blank") await list.goto(`${admin}/comments`);
      const status = await list.evaluate(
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
    await ownerContext.close();
  }
});
