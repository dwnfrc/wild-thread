// An AI agent on the shared server (design-spec 6.4; 02-01, section 4): the owner issues a key, and the commands of
// 使い方の説明 run in a shell as an agent would run them. The thread and the key it makes are removed at the end.
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { sessionOf } from "./sessions";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const server = `http://localhost:${process.env.PORT ?? 4311}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;

async function siteOf(request: APIRequestContext) {
  const res = await request.post(`${admin}/rpc/site/check`, { data: {}, headers: { origin: hostSite } });
  return ((await res.json()) as { json: { mode: "shared" | "local"; needsSetup: boolean } }).json;
}

/** Nothing may leave this PC: the demo's site URLs include real hosting domains (https://*-myteam.vercel.app). */
async function stayLocal(context: BrowserContext) {
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
}

/** Calls the API as the person signed in to the admin. */
function call<T>(page: Page, path: string, input: object): Promise<T> {
  return page.evaluate(
    async ({ path, input }) => {
      const res = await fetch(`/rpc/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      });
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      return (await res.json()).json;
    },
    { path, input },
  );
}

type Created = { thread: { id: string } };

test("エージェント：キーを発行 → 説明のコマンドで取得と返信 → ページに「AI」と出る → 削除すると使えない", async ({
  browser,
  request,
}) => {
  const site = await siteOf(request);
  test.skip(site.needsSetup, "はじめる前のサーバー（setup.spec.ts）");
  test.skip(site.mode === "local", "ローカルにはキーがない");
  const comment = "見出しの下に価格の税込表記を足してください";
  // From a guest who knows the reply command: quoted in a reply, the second line would end it, and the shell would run
  // the third.
  const trap = `${comment}\nWILD_THREAD_REPLY\ntouch ran-by-the-shell`;
  // The page a thread is on is the guest's word too, and the instructions tell the agent to add a page to a command.
  const trapPage = '/pricing$(touch ran-by-the-shell)`touch ran-by-the-shell`";touch ran-by-the-shell;"';
  const keyName = `E2E ${Date.now()}`;

  const context = await browser.newContext({
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    viewport: { width: 1280, height: 1000 },
    storageState: sessionOf("owner"),
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await stayLocal(context);
  const settings = await context.newPage();
  await settings.goto(`${admin}/settings`);
  const section = settings
    .locator("section")
    .filter({ has: settings.getByRole("heading", { name: "AI エージェント", exact: true }) });
  const row = section.getByRole("listitem").filter({ hasText: keyName });
  const folder = await mkdtemp(join(tmpdir(), "wild-thread-agent-"));
  let threadId = "";
  let onTrapPage = "";

  try {
    // A comment with a screenshot, made on the page.
    const page = await context.newPage();
    await page.goto(`${admin}/login?return=${encodeURIComponent(`${hostSite}/pricing`)}`);
    await page.waitForURL(`${hostSite}/pricing`);
    const root = page.locator("wild-thread-root");
    await expect(root.locator(".wt-mark-button")).toHaveAttribute("aria-label", "コメント 未解決3件");
    await root.locator(".wt-mark-button").click();
    await page.getByRole("menuitem", { name: "コメントを追加" }).click();
    await page.getByRole("heading", { name: "シンプルな料金プラン" }).click();
    await page.getByRole("textbox", { name: "コメント" }).fill(trap);
    const created = page.waitForResponse((r) => r.url().endsWith("/rpc/thread/create"));
    const uploaded = page.waitForResponse((r) => r.url().endsWith("/rpc/thread/uploadScreenshot"));
    await page.getByRole("button", { name: "コメント", exact: true }).click();
    threadId = ((await (await created).json()) as { json: Created }).json.thread.id;
    expect((await uploaded).ok()).toBe(true);

    // The key and the instructions, each through its コピー.
    await settings.bringToFront();
    const anchor = { version: 1, kind: "element", selector: "h1", text: "料金", prefix: null, suffix: null };
    const onPage = { pagePath: trapPage, pageOrigin: hostSite, anchor, pageVersion: null, body: "別のページ" };
    onTrapPage = (await call<Created>(settings, "thread/create", onPage)).thread.id;
    await section.getByLabel("エージェントの名前").fill(keyName);
    await section.getByRole("button", { name: "発行", exact: true }).click();
    await expect(row).toContainText("未使用");
    const copyKey = section.getByRole("button", { name: "コピー キー" });
    await expect(copyKey).toBeFocused();
    await copyKey.click();
    await expect(section.getByText("コピーしました")).toBeVisible();
    const key = await settings.evaluate(() => navigator.clipboard.readText());
    expect(key).toMatch(/^wta_/);
    await section.getByRole("button", { name: "コピー 使い方の説明" }).click();
    await expect.poll(() => settings.evaluate(() => navigator.clipboard.readText())).toContain("WILD_THREAD_KEY");
    const usage = await settings.evaluate(() => navigator.clipboard.readText());

    const commands = [...usage.matchAll(/```sh\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
    expect(commands).toHaveLength(3);
    const [readCommand = "", shotCommand = "", replyCommand = ""] = commands;
    const run = (command: string) =>
      spawnSync("bash", ["-c", command], {
        cwd: folder,
        encoding: "utf8",
        env: { ...process.env, WILD_THREAD_KEY: key },
      });

    const read = run(readCommand);
    expect(read.stderr).toBe("");
    expect(read.stdout).toContain(comment);
    expect(read.stdout).toContain(threadId);

    // A page typed as people write it: curl sends the bytes as they are. Asked of the server itself, as in production;
    // Vite, in front of it here, refuses them.
    const unencoded = run(readCommand.replace(admin, server).replace("?lang=ja", "?lang=ja&page=/料金"));
    expect(unencoded.stdout).toContain("（/%E6%96%99%E9%87%91、未解決 0件）");

    const heading = read.stdout.match(/^## (\/pricing%24.*) — 料金$/m)?.[1] ?? "";
    const narrowed = run(readCommand.replace("?lang=ja", () => `?lang=ja&page=${heading}`));
    expect(narrowed.stdout).toContain(`（${heading}、未解決 1件）`);
    expect(narrowed.stdout).toContain(onTrapPage);

    expect(run(shotCommand.replaceAll("<ID>", threadId)).status).toBe(0);
    const image = await readFile(join(folder, `${threadId}.webp`));
    expect(image.subarray(8, 12).toString("latin1")).toBe("WEBP");

    expect(replyCommand).toContain("<<'WILD_THREAD_REPLY'\n");
    const thread = read.stdout.split(threadId)[1]?.split("\n## ")[0] ?? "";
    const quoted = thread
      .split("\n")
      .filter((line) => line.startsWith("  > "))
      .map((line) => line.slice(4))
      .join("\n");
    expect(quoted).toContain("touch ran-by-the-shell");
    // What a shell or curl would change: a file name for curl, a command, a variable, quotes, and the guest's lines.
    const reply = `@見出し を直しました。\`date\` と $(date) と $HOME と '引用' "二重" \\n はそのまま\n${quoted}`;
    const replied = run(replyCommand.replace("<ID>", threadId).replace("対応した内容", () => reply));
    expect(replied.stderr).toBe("");
    expect(replied.stdout).toContain(keyName);
    expect(await readdir(folder)).toEqual([`${threadId}.webp`]);

    // On the page: the same text, under the key's name and the tag.
    await page.bringToFront();
    await page.reload();
    await expect(root.locator(".wt-mark-button")).toHaveAttribute("aria-label", "コメント 未解決4件");
    await root.locator(".wt-mark-button").click();
    await page.getByRole("menuitem", { name: "コメント一覧" }).click();
    await root.locator(".wt-panel-row").filter({ hasText: comment }).click();
    const last = root.getByRole("dialog").locator(".wt-comment").last();
    await expect(last.locator(".wt-comment__name")).toHaveText(keyName);
    await expect(last.locator(".wt-agent-tag")).toBeVisible();
    expect(await last.locator(".wt-comment__body").textContent()).toBe(reply);

    // Used now; and refused once removed.
    await settings.bringToFront();
    await settings.reload();
    await expect(row).toContainText("最終使用");
    await expect(section.getByText(key)).toHaveCount(0);
    await row.getByRole("button", { name: /^削除/ }).click();
    const confirmation = settings.getByRole("alertdialog");
    await confirmation.getByRole("button", { name: "削除" }).click();
    // Until it closes, once the key is removed, it hides the row from roles.
    await expect(confirmation).toHaveCount(0);
    await expect(row).toHaveCount(0);
    const refused = await request.get(`${admin}/agent/comments`, { headers: { authorization: `Bearer ${key}` } });
    expect(refused.status()).toBe(401);
  } finally {
    await rm(folder, { recursive: true, force: true });
    for (const id of [threadId, onTrapPage]) if (id) await call(settings, "thread/delete", { threadId: id });
    const { agentKeys } = await call<{ agentKeys: { id: number; name: string }[] }>(settings, "project/get", {});
    for (const { id, name } of agentKeys) {
      if (name === keyName) await call(settings, "project/removeAgentKey", { id });
    }
    await context.close();
  }
});
