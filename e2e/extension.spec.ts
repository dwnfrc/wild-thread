// The Chrome extension (design-spec 6.9, 02-01 section 2 flow 3, ADR-007; Step 11), loaded from make ext-build's
// output: the popup connects to the dev server, and on the fictional site without its script tag (?embed=0) the
// extension draws the page's screens, signs in through its own window, comments, replies and resolves. It runs in
// whichever mode the dev server was started and removes the comments it makes.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type APIRequestContext, type BrowserContext, chromium, expect, type Page, test } from "@playwright/test";
import { distributedExtensionId } from "../packages/contract/src/extension-id";
import { pngSize } from "./icons";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;
const password = process.env.SEED_PASSWORD || "wild-thread-demo";
const extensionPath = join(process.cwd(), "apps/extension/.output/chrome-mv3");
/** Fixed by the manifest's key (ADR-007), and allowed by the server without setting EXTENSION_IDS. */
const extensionId = distributedExtensionId;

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
const pins = (page: Page) => root(page).locator(".wt-pin:not([hidden])");

test.describe("Chrome 拡張", () => {
  test.describe.configure({ mode: "serial" });
  let mode: "shared" | "local";
  let context: BrowserContext;
  let profile: string;
  const made: string[] = [];
  /**
   * What wild-thread wrote to the consoles of this browser's pages. The extension's lines show as its errors on
   * chrome://extensions; the page's own script and the admin start theirs the same way.
   */
  const logged: string[] = [];

  test.beforeAll(async ({ request }) => {
    mode = await modeOf(request);
    profile = mkdtempSync(join(tmpdir(), "wild-thread-extension-"));
    // Extensions need the full Chromium (ADR-012), which the "chromium" channel runs headless.
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });
    await stayLocal(context);
    context.on("console", (message) => {
      if (message.text().startsWith("[wild-thread]")) logged.push(`${message.page()?.url()}: ${message.text()}`);
    });
  });

  test.afterEach(() => {
    expect(logged.splice(0)).toEqual([]);
  });

  // Removed through this browser's admin session: the extension's sign-in window signed 加藤 (the owner, who may
  // delete) in here, so no other sign-in is needed (sign-ins are limited to ten a minute, 02-01 section 7).
  test.afterAll(async () => {
    if (made.length > 0) {
      const page = await context.newPage();
      await page.goto(`${admin}/comments`);
      for (const threadId of made.splice(0)) {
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
    }
    await context?.close();
    rmSync(profile, { recursive: true, force: true });
  });

  test("manifest の key で ID が決まっている", async () => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    expect(new URL(worker.url()).host).toBe(extensionId);
    // The token is kept from content scripts (02-01 section 2, flow 3): this Chrome takes that for local storage.
    const level = await worker.evaluate(async () => {
      const { storage } = (globalThis as unknown as Extension).chrome;
      try {
        await storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
        return "ok";
      } catch (error) {
        return String(error);
      }
    });
    expect(level).toBe("ok");
  });

  test("拡張機能のアイコンは印で、16、32、48、128 の大きさがある（4.4）", async () => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const icons = await worker.evaluate(async () => {
      const { runtime } = (globalThis as unknown as Extension).chrome;
      const listed = runtime.getManifest().icons ?? {};
      return Promise.all(
        Object.entries(listed).map(async ([size, path]) => {
          const res = await fetch(runtime.getURL(path));
          const bytes = Array.from(new Uint8Array(await res.arrayBuffer()));
          return { size, ok: res.ok, type: res.headers.get("content-type"), bytes };
        }),
      );
    });
    expect(icons.map((icon) => icon.size).sort((a, b) => Number(a) - Number(b))).toEqual(["16", "32", "48", "128"]);
    for (const { size, ok, type, bytes } of icons) {
      expect({ ok, type }, size).toEqual({ ok: true, type: "image/png" });
      const file = readFileSync(join(process.cwd(), `apps/extension/public/icon/${size}.png`));
      expect(Buffer.from(bytes).equals(file), `icon ${size} is the committed image (make icons)`).toBe(true);
      expect(pngSize(file), `icon ${size}`).toEqual({ width: Number(size), height: Number(size) });
    }
  });

  test("設定：URL の形が違えば欄の下に出し、保存するとつながってプロジェクト名を出す（6.9）", async () => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    const field = page.getByLabel("サーバーの URL");
    await expect(field).toHaveValue("");
    await expect(page.locator(".wt-popup__status")).toHaveCount(0);
    await field.fill("localhost:4310");
    await page.getByRole("button", { name: "保存" }).click();
    await expect(page.locator(".wt-field__error")).toHaveText("URL の形が正しくありません");
    await expect(field).toBeFocused();
    await field.fill(`${admin}/comments`);
    await field.press("Enter");
    await expect(field).toHaveValue(admin);
    await expect(page.getByRole("status")).toHaveText("接続中サイトリニューアル");
    // Opened again, it checks the saved server again.
    await page.reload();
    await expect(field).toHaveValue(admin);
    await expect(page.getByRole("status")).toHaveText("接続中サイトリニューアル");
    await page.close();
  });

  test("ページに script タグがあれば、そちらが描き、拡張機能は描かない", async () => {
    const page = await context.newPage();
    await page.goto(`${hostSite}/pricing`);
    await expect(mark(page)).toBeVisible();
    // Long enough for the extension's own site.check to have come back.
    await page.waitForTimeout(1000);
    await expect(root(page)).toHaveCount(1);
    await page.close();
  });

  test("サイトの URL に当てはまらないページ（127.0.0.1）には描かない（ローカルは、その PC のページなので描く）", async () => {
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${new URL(hostSite).port}/pricing?embed=0`);
    await page.waitForTimeout(1000);
    await expect(root(page)).toHaveCount(mode === "local" ? 1 : 0);
    await page.close();
  });

  test("ログイン → コメント → 返信 → 解決（拡張機能だけのページで）", async () => {
    const page = await context.newPage();
    await page.goto(`${hostSite}/pricing?embed=0`);
    if (mode === "shared") {
      await expect(mark(page)).toHaveAttribute("aria-label", "コメント");
      await mark(page).click();
      // The sign-in opens in the extension's own window (launchWebAuthFlow) and the page stays.
      const opened = context.waitForEvent("page");
      await page.getByRole("menuitem", { name: "ログイン" }).click();
      const signIn = await opened;
      await signIn.waitForURL(/\/login\?return=/);
      // That window follows the browser's own language, not the page's locale set for the test.
      await expect(signIn.getByText(/ログインすると拡張機能に戻ります|you'll go back to the extension/)).toBeVisible();
      await signIn.getByLabel(/メールアドレス|Email/).fill("kato@example.com");
      await signIn.getByLabel(/パスワード|Password/).fill(password);
      await signIn.getByRole("button", { name: /ログイン|Log in/ }).click();
      await signIn.waitForEvent("close");
      expect(new URL(page.url()).pathname).toBe("/pricing");
    }
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    await expect(pins(page)).toHaveCount(2);
    // The fonts come from the extension at its per-session address, not at its ID (use_dynamic_url).
    const fontUrls = await page.evaluate(() =>
      [...document.adoptedStyleSheets].flatMap((sheet) =>
        [...sheet.cssRules].map((rule) => rule.cssText).filter((text) => text.includes("@font-face")),
      ),
    );
    expect(fontUrls.join("\n")).toContain("chrome-extension://");
    expect(fontUrls.join("\n")).not.toContain(extensionId);
    await expect.poll(() => page.evaluate(() => document.fonts.check('14px "wt-inter"'))).toBe(true);

    await mark(page).click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    await page.getByRole("link", { name: "機能" }).click();
    const field = page.getByRole("textbox", { name: "コメント" });
    await expect(field).toBeFocused();
    await field.fill(body);
    await page.keyboard.press("Control+Enter");
    await expect(root(page).getByRole("status")).toHaveText("コメントしました");
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決4件");
    await expect(pins(page)).toHaveCount(3);
    const pin = pins(page).first();
    await expect(pin).toHaveAttribute("aria-label", "加藤のコメント");

    await pin.click();
    const reply = page.getByRole("textbox", { name: "返信" });
    await reply.fill("内税です");
    await page.getByRole("button", { name: "返信", exact: true }).click();
    await expect(root(page).getByText("内税です")).toBeVisible();
    await page.getByRole("button", { name: "解決", exact: true }).click();
    await expect(pins(page)).toHaveCount(2);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");

    // The admin, in the same browser (the sign-in window left its session here): the comment, resolved, with the
    // screenshot cut from the screen (captureVisibleTab) and sent through the background.
    const list = await context.newPage();
    await list.goto(`${admin}/comments`);
    const threads = await list.evaluate(() =>
      fetch("/rpc/thread/list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: { status: "all", pagePath: "/pricing" } }),
      }).then((r) => r.json() as Promise<{ json: { threads: Summary[] } }>),
    );
    const mine = threads.json.threads.find((thread) => thread.firstComment.body === body);
    expect(mine).toMatchObject({ status: "resolved", hasScreenshot: true, replyCount: 1 });
    if (mine) made.push(mine.id);
    await list.close();
    await page.close();
  });

  test("「ページで開く」：拡張機能だけのページでも、コードを引き換えてログインしたままスレッドが開く（02-01 の2章、3）", async () => {
    test.skip(mode === "local", "ローカルにはログインのコードがない");
    // Signed out of the extension first (it has no ログアウト; the token is dropped as a refused one would be).
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.evaluate(
      (server) => (globalThis as unknown as Extension).chrome.runtime.sendMessage({ kind: "forgetToken", server }),
      admin,
    );
    await popup.close();
    const before = await context.newPage();
    await before.goto(`${hostSite}/pricing?embed=0`);
    await expect(mark(before)).toHaveAttribute("aria-label", "コメント");
    await before.close();

    // The admin's ページで開く, as its code reaches the page (Comments.tsx asks auth.createLoginCode the same way).
    const adminPage = await context.newPage();
    await adminPage.goto(`${admin}/comments`);
    const redirectTo = await adminPage.evaluate(async (target) => {
      const call = (path: string, json: unknown) =>
        fetch(`/rpc/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json }),
        }).then((r) => r.json());
      const listed = (await call("thread/list", { status: "open", pagePath: "/pricing" })) as {
        json: { threads: { id: string }[] };
      };
      const id = listed.json.threads[0]?.id;
      const made = (await call("auth/createLoginCode", { returnTo: `${target}#wild-thread=${id}` })) as {
        json: { redirectTo: string };
      };
      return made.json.redirectTo;
    }, `${hostSite}/pricing?embed=0`);
    await adminPage.close();

    // A new tab, as ページで開く opens one.
    const page = await context.newPage();
    await page.goto(redirectTo);
    await expect(mark(page)).toHaveAttribute("aria-label", "コメント 未解決3件");
    await expect(root(page).getByRole("dialog")).toBeVisible();
    // Read and taken off the URL (02-01, section 2).
    expect(new URL(page.url()).hash).toBe("");
    await expect(root(page)).toHaveCount(1);
    await page.close();
  });
});

/** The extension's own chrome API (in its popup page or its service worker), as far as the test uses it. */
type Extension = {
  chrome: {
    runtime: {
      sendMessage: (message: unknown) => Promise<unknown>;
      getManifest: () => { icons?: Record<string, string> };
      getURL: (path: string) => string;
    };
    storage: { local: { setAccessLevel: (options: { accessLevel: string }) => Promise<void> } };
  };
};
type Summary = {
  id: string;
  status: string;
  hasScreenshot: boolean;
  replyCount: number;
  firstComment: { body: string };
};
const body = "拡張機能から：税込か税抜きかを書いてください";
