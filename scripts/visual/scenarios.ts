// States of the real screens for `make visual` (docs/mocks/overlay.html's ?state=, login.html's ?page=). A map.json
// entry names one with `scenario`; it runs after the entry's URL has loaded. Nothing here changes the dev data:
// failures are made by answering requests in the browser, and the comment field is never sent.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "@playwright/test";

export type Origins = { admin: string; hostSite: string };

/** Who is signed in for an entry: a demo user (design-spec 8), or nobody. */
export type Session = "kato" | "none";

const emails = { kato: "kato@example.com" } as const;
const password = process.env.SEED_PASSWORD || "wild-thread-demo";

/**
 * Requests to anything but this PC are refused. The sign-in hands login codes to pages under the site URLs, and the
 * demo's include real hosting domains (https://*-myteam.vercel.app); a code must never leave for one of them.
 */
export async function stayLocal(context: BrowserContext): Promise<void> {
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
}

const root = (page: Page) => page.locator("wild-thread-root");
const mark = (page: Page) => root(page).locator(".wt-mark-button");

/** Waits until the page side has loaded the comments (the mark reads out the count). */
async function overlayReady(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.querySelector("wild-thread-root")?.shadowRoot?.querySelector('.wt-mark-button[aria-label*="未解決"]'),
  );
}

async function settle(page: Page): Promise<void> {
  // Menus and windows open on the next frame; the pins follow the page a frame later.
  await page.waitForTimeout(400);
}

/**
 * Signs in once and keeps the session: Better Auth allows ten sign-ins a minute (02-01, section 7), fewer than the
 * entries. The admin's cookie and the page's token (from the login code) both land in the saved state.
 */
export async function signedInState(browser: Browser, origins: Origins, who: keyof typeof emails) {
  const context = await browser.newContext({ locale: "ja-JP" });
  await stayLocal(context);
  const page = await context.newPage();
  await page.goto(`${origins.admin}/login`);
  await page.getByLabel("メールアドレス").fill(emails[who]);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン" }).click();
  await page.waitForURL(/\/comments/);
  await page.goto(`${origins.admin}/login?return=${encodeURIComponent(`${origins.hostSite}/pricing`)}`);
  await page.waitForURL(`${origins.hostSite}/pricing`);
  await overlayReady(page);
  const state = await context.storageState();
  await context.close();
  return state;
}

/**
 * The comment list as in docs/mocks/comment-list.html: opened on staging.example.com (the 開く環境 the browser
 * remembers), with the first comment's replies shown. `answer` swaps a request's answer before the page loads again.
 */
async function openComments(page: Page, answer?: (page: Page) => Promise<unknown>) {
  await page.evaluate(() => localStorage.setItem("wild-thread:environment", "https://staging.example.com"));
  await answer?.(page);
  await page.reload({ waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
}

const emptyList = { json: { threads: [], counts: { open: 0, resolved: 0 }, pages: [] } };

async function openMenu(page: Page) {
  await mark(page).click();
  await settle(page);
}

async function pick(page: Page, selector: string) {
  await openMenu(page);
  await page.getByRole("menuitem", { name: "コメントを追加" }).click();
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`${selector} has no box`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await settle(page);
  return box;
}

async function compose(page: Page) {
  const box = await pick(page, "#price-standard");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await settle(page);
  await page.keyboard.type("税込か税抜きかを書いてください");
  await settle(page);
}

/** As overlay.html does for phones: the place of the open comment near the top of the screen. */
async function scrollPlaceUp(page: Page, selector: string) {
  await page.locator(selector).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 150));
  await settle(page);
}

async function openPin(page: Page, name: string) {
  await root(page).locator(`.wt-pin[aria-label="${name}のコメント"]`).click();
  await settle(page);
}

/** The mocks show the form filled in, with nothing focused. */
async function signInForm(page: Page) {
  await page.getByLabel("メールアドレス").fill(emails.kato);
  await page.getByLabel("パスワード").fill(password);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForFunction(() => document.activeElement === document.body);
}

/** The sign-in answers as Better Auth would, without trying (a wrong password would count against the limit). */
async function signInAnswer(page: Page, status: number, body: object) {
  await page.route("**/api/auth/sign-in/email", (route) => route.fulfill({ status, json: body }));
  await signInForm(page);
  await page.getByRole("button", { name: "ログイン" }).click();
  await page.locator(".wt-form-error").waitFor();
  // Nothing focused or hovered, as in the mocks.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 0);
}

/** The settings once its items are in. */
async function settingsReady(page: Page) {
  await page.locator(".wt-settings__card").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
}

/** The local mode on the shared dev server: what the local settings would answer (docs/mocks/settings.html?mode=local). */
async function answerLocal(page: Page) {
  await page.route("**/rpc/site/check", async (route) => {
    const body = (await (await route.fetch()).json()) as { json: Record<string, unknown> };
    await route.fulfill({ json: { json: { ...body.json, mode: "local", siteUrls: ["http://localhost:5173"] } } });
  });
  await page.route("**/rpc/project/get", async (route) => {
    const body = (await (await route.fetch()).json()) as {
      json: { name: string; members: { role: string }[] };
    };
    await route.fulfill({
      json: {
        json: {
          name: body.json.name,
          urls: [
            { id: 1, url: "http://localhost:5173" },
            { id: 2, url: "http://localhost:3000" },
          ],
          invites: [],
          members: body.json.members.filter((m) => m.role === "owner"),
          agentKeys: [],
        },
      },
    });
  });
}

const year = new Date().getFullYear();
const agentKeys = {
  claude: {
    id: 2,
    name: "Claude Code",
    createdAt: `${year}-12-06T01:00:00.000Z`,
    lastUsedAt: `${year}-12-06T05:05:00.000Z`,
  },
  codex: { id: 1, name: "Codex", createdAt: `${year}-12-05T01:00:00.000Z`, lastUsedAt: null },
};

/** The settings with keys for agents, answered in the browser: the dev data has none, and a real one would stay in it. */
async function openAgents(page: Page, keys: object[] = Object.values(agentKeys)) {
  await page.route("**/rpc/project/get", async (route) => {
    const body = (await (await route.fetch()).json()) as { json: object };
    await route.fulfill({ json: { json: { ...body.json, agentKeys: keys } } });
  });
  await page.reload({ waitUntil: "networkidle" });
  await settingsReady(page);
}

/** An agent's reply at the end of 加藤's comment (thread-agent.html), answered in the browser. */
async function answerAgentReply(page: Page) {
  type Thread = { anchor: { text: string }; comments: object[] };
  const add = (thread: Thread) =>
    thread.anchor.text === "申し込みはこちら"
      ? {
          ...thread,
          comments: [
            ...thread.comments,
            {
              id: "01a23ffe-e880-742e-b4a1-055b30c22aaa",
              authorName: "Claude Code",
              authorId: null,
              byAgent: true,
              body: "ボタンの文言を「14日間無料で試す」に変更しました。ステージングに反映済みです。",
              createdAt: `${year}-12-06T05:05:00.000Z`,
            },
          ],
        }
      : thread;
  await page.route("**/rpc/thread/{get,listForPage}", async (route) => {
    const { json } = (await (await route.fetch()).json()) as { json: { thread?: Thread; threads?: Thread[] } };
    await route.fulfill({
      json: { json: json.thread ? { thread: add(json.thread) } : { threads: json.threads?.map(add) } },
    });
  });
  await page.reload({ waitUntil: "networkidle" });
}

/** A server nobody has begun yet (はじめる), shared or local, with or without the repository's project.json. */
async function answerSetup(page: Page, mode: "shared" | "local", projectName: string | null) {
  await page.route("**/rpc/site/check", async (route) => {
    const body = (await (await route.fetch()).json()) as { json: Record<string, unknown> };
    await route.fulfill({ json: { json: { ...body.json, mode, needsSetup: true, projectName } } });
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".wt-auth__form").waitFor();
}

/** The popup page framed as the mock shows it (fixtures/ui-gallery: .g-popup-page and .g-popup-frame). */
async function framePopup(page: Page) {
  await page.addStyleTag({ content: readFileSync(join(process.cwd(), "fixtures/ui-gallery/src/gallery.css"), "utf8") });
  await page.evaluate(() => {
    const popup = document.querySelector(".wt-popup");
    if (!popup?.parentElement) throw new Error("no popup");
    const pageEl = document.createElement("div");
    pageEl.className = "g-popup-page";
    const frame = document.createElement("div");
    frame.className = "g-popup-frame";
    popup.parentElement.append(pageEl);
    pageEl.append(frame);
    frame.append(popup);
  });
  await settle(page);
}

async function popupSaved(page: Page, server: string, shows: string) {
  await framePopup(page);
  await page.getByLabel("サーバーの URL").fill(server);
  await page.getByRole("button", { name: "保存" }).click();
  await page.locator(".wt-popup__status").filter({ hasText: shows }).waitFor();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 0);
  await settle(page);
}

/** An invite link for guests of the demo project, answered in the browser (no token of the dev data is needed). */
async function answerInvite(page: Page) {
  await page.route("**/rpc/auth/lookupInvite", (route) =>
    route.fulfill({ json: { json: { projectName: "サイトリニューアル", role: "guest" } } }),
  );
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".wt-auth__form input").first().waitFor();
}

/** Fills a sign-up form as the mocks show it, and leaves nothing focused. */
async function fill(page: Page, fields: Record<string, string>) {
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

async function submitAndBlur(page: Page, name: string, shows = ".wt-field__error") {
  await page.getByRole("button", { name, exact: true }).click();
  await page.locator(shows).first().waitFor();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 0);
  await settle(page);
}

const invited = { 名前: "田中", メールアドレス: "tanaka@client.example.jp", パスワード: "password" };

type Scenario = { session: Session; run: (page: Page, context: BrowserContext, origins: Origins) => Promise<void> };

/** The comment list on the page (design-spec 6.13): the menu's コメント一覧, then the rows once they are in. */
async function openPanel(page: Page, filter?: string) {
  await overlayReady(page);
  await openMenu(page);
  await page.getByRole("menuitem", { name: "コメント一覧" }).click();
  if (filter) await root(page).locator(".wt-panel").getByRole("button", { name: filter, exact: true }).click();
  await page.waitForFunction(
    () => !document.querySelector("wild-thread-root")?.shadowRoot?.querySelector('.wt-panel[aria-busy="true"]'),
  );
  await settle(page);
}

/** Opens a row of the panel: the comment's text, or its target's quote. */
async function openRow(page: Page, text: string) {
  await root(page).locator(".wt-panel-row").filter({ hasText: text }).click();
  await settle(page);
}

const emptyPage = { json: { threads: [] } };

export const scenarios: Record<string, Scenario> = {
  "overlay-thread": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      await openPin(page, "加藤");
    },
  },
  "overlay-thread-mobile": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      await scrollPlaceUp(page, "#cta-standard");
      await openPin(page, "加藤");
    },
  },
  "overlay-thread-agent": {
    session: "kato",
    run: async (page) => {
      await answerAgentReply(page);
      await openPanel(page);
      await openRow(page, "申し込みはこちら");
    },
  },
  "comments-agent": { session: "kato", run: (page) => openComments(page, answerAgentReply) },
  "overlay-menu": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      await openMenu(page);
    },
  },
  "overlay-picking": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      await pick(page, "#price-standard");
    },
  },
  "overlay-commenting": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      await compose(page);
    },
  },
  "overlay-commenting-mobile": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      await scrollPlaceUp(page, "#price-standard");
      const box = await page.locator("#price-standard").boundingBox();
      if (!box) throw new Error("#price-standard has no box");
      await openMenu(page);
      await page.getByRole("menuitem", { name: "コメントを追加" }).click();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await settle(page);
      await page.keyboard.type("税込か税抜きかを書いてください");
      await settle(page);
    },
  },
  "overlay-failed": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      await page.route("**/rpc/thread/create", (route) => route.abort());
      await compose(page);
      await page.keyboard.press("Control+Enter");
      await root(page).locator(".wt-window__error").waitFor();
      await settle(page);
    },
  },
  "overlay-lost": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      await openMenu(page);
      await page.getByRole("menuitem", { name: /対象が見つからないコメント/ }).click();
      await root(page).locator(".wt-shot img").waitFor();
      await settle(page);
    },
  },
  "overlay-resolved": {
    session: "kato",
    run: async (page, _context, origins) => {
      // A resolved comment opened from the comment list: "/#wild-thread=<id>" (02-01, section 2). The entry starts on
      // another path, so this is a new page that reads the hash.
      const id = await page.evaluate(async (server) => {
        const res = await fetch(`${server}/rpc/thread/list`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${JSON.parse(localStorage.getItem(`wild-thread:${server}`) ?? "{}").token?.value}`,
          },
          body: JSON.stringify({ json: { status: "resolved", pagePath: "/" } }),
        });
        const body = (await res.json()) as { json: { threads: { id: string; anchor: { text: string } }[] } };
        return body.json.threads.find((t) => t.anchor.text === "3つの特長")?.id;
      }, origins.admin);
      if (!id) throw new Error("the resolved demo comment is missing");
      await page.goto(`${origins.hostSite}/#wild-thread=${id}`, { waitUntil: "networkidle" });
      await overlayReady(page);
      await root(page).locator(".wt-resolved-note").waitFor();
      await settle(page);
    },
  },
  "overlay-signed-out": {
    session: "none",
    run: async (page) => {
      await mark(page).waitFor();
      await openMenu(page);
    },
  },
  "overlay-offline": {
    session: "kato",
    run: async (page) => {
      // The page remembers the server from the signed-in visit; now no request gets through (design-spec 6.1).
      await overlayReady(page);
      await page.route("**/rpc/**", (route) => route.abort());
      await page.reload({ waitUntil: "networkidle" });
      await mark(page).waitFor();
      await openMenu(page);
    },
  },
  "panel-list": { session: "kato", run: (page) => openPanel(page) },
  "panel-all": { session: "kato", run: (page) => openPanel(page, "すべて") },
  "panel-filtered": { session: "kato", run: (page) => openPanel(page, "解決済み") },
  "panel-thread": {
    session: "kato",
    run: async (page) => {
      await openPanel(page);
      await openRow(page, "申し込みはこちら");
    },
  },
  "panel-lost": {
    session: "kato",
    run: async (page) => {
      await openPanel(page);
      await openRow(page, "年額なら2か月分お得");
      await root(page).locator(".wt-shot img").waitFor();
      await settle(page);
    },
  },
  "panel-empty": {
    session: "kato",
    run: async (page) => {
      // A page with no comments: both lists answer empty, from the page's load on.
      await page.route("**/rpc/thread/listForPage", (route) => route.fulfill({ json: emptyPage }));
      await page.route("**/rpc/thread/list", (route) => route.fulfill({ json: emptyList }));
      await page.reload({ waitUntil: "networkidle" });
      await openPanel(page);
    },
  },
  "panel-error": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      await page.route("**/rpc/thread/list", (route) => route.abort());
      await openPanel(page);
    },
  },
  "panel-loading": {
    session: "kato",
    run: async (page) => {
      await overlayReady(page);
      // The resolved ones never answer: the panel stays loading.
      await page.route("**/rpc/thread/list", () => {});
      await openMenu(page);
      await page.getByRole("menuitem", { name: "コメント一覧" }).click();
      await root(page).locator('.wt-panel[aria-busy="true"]').waitFor();
      await settle(page);
    },
  },
  comments: { session: "kato", run: (page) => openComments(page) },
  "comments-export": {
    session: "kato",
    run: async (page) => {
      // The mock shows the first item under the pointer (is-hover).
      await openComments(page);
      await page.getByRole("button", { name: "エクスポート" }).click();
      await page.getByRole("menuitem", { name: "Markdown をコピー" }).hover();
      await settle(page);
    },
  },
  "comments-delete": {
    session: "kato",
    run: async (page) => {
      await openComments(page);
      await page.getByRole("button", { name: "このコメントの操作" }).click();
      await page.getByRole("menuitem", { name: "削除" }).click();
      await settle(page);
    },
  },
  "comments-detail-mobile": {
    session: "kato",
    // No mock: a comment opened on a phone, compared with the list's mock for the frame and the header.
    run: async (page) => {
      await openComments(page);
      await page.locator(".wt-row").filter({ hasText: "割引は2か月分ではなく1か月分です" }).tap();
      await page.locator(".wt-detail__comments li").nth(2).waitFor();
      await settle(page);
    },
  },
  "comments-empty": {
    session: "kato",
    run: (page) =>
      openComments(page, (p) => p.route("**/rpc/thread/list", (route) => route.fulfill({ json: emptyList }))),
  },
  "comments-error": {
    session: "kato",
    run: (page) => openComments(page, (p) => p.route("**/rpc/thread/list", (route) => route.abort())),
  },
  "comments-local": {
    session: "kato",
    // The local mode on the shared dev server: site.check says "local", with the one site URL of this PC. The other
    // scenarios sign in, which needs the shared mode; the real local mode is covered by make e2e under make dev-local.
    run: (page) =>
      openComments(page, (p) =>
        p.route("**/rpc/site/check", async (route) => {
          const body = (await (await route.fetch()).json()) as { json: Record<string, unknown> };
          await route.fulfill({ json: { json: { ...body.json, mode: "local", siteUrls: ["http://localhost:5173"] } } });
        }),
      ),
  },
  // The states' phone and dark versions without a mock of their own are compared with settings-mobile.png and the
  // light mock of the state (map.json).
  settings: { session: "kato", run: settingsReady },
  "settings-copied": {
    session: "kato",
    run: async (page, context, origins) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: origins.admin });
      await settingsReady(page);
      await page.locator(".wt-settings__invites li").first().getByRole("button", { name: "コピー" }).click();
      await page.locator(".wt-settings__copied").waitFor();
      await page.mouse.move(0, 0);
      await settle(page);
    },
  },
  "settings-url-error": {
    session: "kato",
    run: async (page) => {
      await settingsReady(page);
      await page.getByLabel("追加するサイトの URL").fill("staging.example");
      await page.getByRole("button", { name: "追加" }).click();
      await page.locator(".wt-field__error").waitFor();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.mouse.move(0, 0);
      await settle(page);
    },
  },
  "settings-remove": {
    session: "kato",
    run: async (page) => {
      await settingsReady(page);
      await page
        .locator(".wt-settings__members li")
        .filter({ hasText: "田中" })
        .getByRole("button", { name: "削除" })
        .click();
      await page.getByRole("alertdialog").waitFor();
      await settle(page);
    },
  },
  "settings-agents": { session: "kato", run: (page) => openAgents(page) },
  "settings-agents-none": { session: "kato", run: (page) => openAgents(page, []) },
  "settings-agents-issued": {
    session: "kato",
    run: async (page) => {
      await openAgents(page, [agentKeys.codex]);
      await page.route("**/rpc/project/issueAgentKey", (route) =>
        route.fulfill({
          json: {
            json: {
              agentKey: { ...agentKeys.claude, lastUsedAt: null },
              key: "wta_7Kq2mZt0Xa91pLr4VbN8cYh3JdQ6sWe5GfU1oTiRk2A",
            },
          },
        }),
      );
      await page.getByLabel("エージェントの名前").fill("Claude Code");
      await submitAndBlur(page, "発行", ".wt-settings__issued");
    },
  },
  "settings-agents-usage": {
    session: "kato",
    run: async (page) => {
      await openAgents(page);
      await submitAndBlur(page, "表示 使い方の説明", ".wt-settings__usage pre");
    },
  },
  "settings-agents-name-error": {
    session: "kato",
    run: async (page) => {
      await openAgents(page);
      await submitAndBlur(page, "発行");
    },
  },
  "settings-agents-remove": {
    session: "kato",
    run: async (page) => {
      await openAgents(page);
      await page.getByRole("button", { name: /^削除 Claude Code/ }).click();
      await page.getByRole("alertdialog").waitFor();
      await settle(page);
    },
  },
  "settings-local": {
    session: "kato",
    run: async (page) => {
      await answerLocal(page);
      await page.reload({ waitUntil: "networkidle" });
      await settingsReady(page);
    },
  },
  // The extension's own popup (design-spec 6.9). Chrome draws the popup's frame; the mock shows it on a grey page
  // with a shadow, so the page is framed as the gallery frames it. Only the connected state has a mock: the others
  // are compared with it.
  "extension-popup": { session: "none", run: (page, _context, origins) => popupSaved(page, origins.admin, "接続中") },
  "extension-popup-empty": { session: "none", run: (page) => framePopup(page) },
  "extension-popup-offline": {
    session: "none",
    // A port nothing listens on, on this PC.
    run: (page) => popupSaved(page, "http://localhost:4399", "サーバーに接続できません"),
  },
  "extension-popup-url-error": {
    session: "none",
    run: async (page) => {
      await framePopup(page);
      await page.getByLabel("サーバーの URL").fill("review.example.com");
      await page.getByRole("button", { name: "保存" }).click();
      await page.locator(".wt-field__error").waitFor();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await settle(page);
    },
  },
  // The join and setup screens have no phone mocks: phones are compared with login-mobile.png, the frame they share
  // with the sign-in (design-spec 6.8), and dark versions with the light mock of the state.
  "join-invite": {
    session: "none",
    run: async (page) => {
      await answerInvite(page);
      await fill(page, invited);
      await settle(page);
    },
  },
  "join-error-password": {
    session: "none",
    run: async (page) => {
      await answerInvite(page);
      await fill(page, { ...invited, パスワード: "pass" });
      await submitAndBlur(page, "アカウントを作成して参加");
    },
  },
  "join-error-email": {
    session: "none",
    run: async (page) => {
      await answerInvite(page);
      await fill(page, { ...invited, メールアドレス: "tanaka@client" });
      await submitAndBlur(page, "アカウントを作成して参加");
    },
  },
  "join-error-limit": {
    session: "none",
    // No PNG of the mock's state (login.html?page=invite&error=limit): compared with join-invite.png; the line above
    // the button is login-limit.png's.
    run: async (page) => {
      await answerInvite(page);
      await page.route("**/rpc/auth/join", (route) =>
        route.fulfill({
          status: 429,
          json: {
            json: {
              defined: true,
              code: "TOO_MANY_REQUESTS",
              status: 429,
              message: "rate limited",
              data: { reason: "RATE_LIMITED", requestId: "visual" },
            },
          },
        }),
      );
      await fill(page, invited);
      await submitAndBlur(page, "アカウントを作成して参加", ".wt-form-error");
    },
  },
  "join-invalid": {
    session: "none",
    // No mock: the stale link shows only its heading (design-spec 6.8), compared with join-invite.png for the frame.
    run: async (page) => {
      await page.route("**/rpc/auth/lookupInvite", (route) =>
        route.fulfill({
          status: 404,
          json: {
            json: {
              defined: true,
              code: "NOT_FOUND",
              status: 404,
              message: "invite revoked",
              data: { reason: "INVITE_REVOKED", requestId: "visual" },
            },
          },
        }),
      );
      await page.reload({ waitUntil: "networkidle" });
      await page.locator(".wt-auth__head").waitFor();
      await settle(page);
    },
  },
  "join-first": {
    session: "none",
    run: async (page) => {
      await answerSetup(page, "shared", null);
      await fill(page, {
        プロジェクト名: "サイトリニューアル",
        名前: "加藤",
        メールアドレス: emails.kato,
        パスワード: "password",
      });
      await settle(page);
    },
  },
  "join-first-local": {
    session: "none",
    run: async (page) => {
      await answerSetup(page, "local", null);
      await fill(page, { プロジェクト名: "サイトリニューアル", 名前: "加藤" });
      await settle(page);
    },
  },
  "join-first-local-existing": {
    session: "none",
    run: async (page) => {
      await answerSetup(page, "local", "サイトリニューアル");
      await fill(page, { 名前: "佐藤" });
      await settle(page);
    },
  },
  login: { session: "none", run: signInForm },
  "login-error": {
    session: "none",
    run: (page) => signInAnswer(page, 401, { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" }),
  },
  "login-limit": { session: "none", run: (page) => signInAnswer(page, 429, { message: "Too many requests" }) },
  "login-return": {
    session: "kato",
    run: async (page) => {
      await page.getByRole("button", { name: "戻る" }).waitFor();
    },
  },
};
