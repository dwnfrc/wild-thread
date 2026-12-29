// /agent/* (02-01, section 5): reading and replying with a key from the settings, and what a key cannot do.
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  type ApiClient,
  demo,
  demoPassword,
  plainErrorOf,
  reasonOf,
  rpcErrorOf,
  useApiTestResources,
  webp,
} from "../api-test-support";
import { demoUsers } from "../db/demo-data";
import * as t from "../db/schema";

const { start } = useApiTestResources();

const uuidV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type AgentBody = string | Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>;

/** A server with one key, and requests that carry it. */
async function startWithKey(options: Parameters<typeof start>[0] = {}) {
  const api = start(options);
  const owner = await api.cookieClient("kato");
  const { agentKey, key } = await owner.project.issueAgentKey({ name: "Claude Code" });
  const agent = (path: string, init: RequestInit = {}) =>
    api.request(path, { ...init, headers: { Authorization: `Bearer ${key}`, ...(init.headers as object) } });
  const reply = (threadId: string, body: AgentBody, init: RequestInit = {}) =>
    agent(`/agent/comments/${threadId}/replies`, { method: "POST", body, ...init });
  return { ...api, owner, agentKey, key, agent, reply };
}

const reasonIn = async (res: Response) => (await plainErrorOf(res)).data.reason;
const headings = (text: string) => text.split("\n").filter((line) => line.startsWith("## "));

describe("GET /agent/comments", () => {
  test("省略時は、未解決のコメントを英語の Markdown で返す", async () => {
    const api = await startWithKey();
    const res = await api.agent("/agent/comments");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Request-Id")).toMatch(uuidV7);
    const text = await res.text();
    const open = (await api.client("kato").thread.list({ status: "open" })).counts.open;
    expect(text.split("\n")[0]).toBe(`# Comments on サイトリニューアル (${open} open)`);
    expect(headings(text)).toHaveLength(open);
    expect(text).toContain("- Status: Open\n");
    expect(text).not.toContain("Resolved");
  });

  test("書いた人のロールを付ける。削除された人のロールは残り、インポートしたコメントは「インポート」になる", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingDiscount);
    await api.client("tanaka").thread.uploadScreenshot({ threadId, image: webp() });
    await api.owner.project.removeMember({ userId: api.idOf("tanaka") });
    await api.reply(threadId, "直しました");
    api.db
      .update(t.comment)
      .set({ userId: null, authorName: "前の環境の人" })
      .where(eq(t.comment.body, "確認します"))
      .run();
    const text = await (await api.agent("/agent/comments?lang=ja&page=/pricing")).text();
    const section = text.split("\n## ").find((part) => part.includes(threadId)) ?? "";
    expect(section.split("\n").slice(1)).toEqual([
      `- ID: ${threadId}`,
      "- 状態: 未解決（対象が見つからない）",
      "- 場所: テキスト「年額なら2か月分お得」",
      expect.stringMatching(/^- 前後のテキスト: 直前「[^」]+」、直後「[^」]+」$/),
      expect.stringMatching(/^- テキストを含む要素: `[^`]+`$/),
      "- コメントしたときの画面: あり",
      "- [ゲスト] 2026-12-04T07:40:00Z 田中",
      "  > 割引は2か月分ではなく1か月分です",
      "- [インポート] 2026-12-05T00:12:00Z 前の環境の人",
      "  > 確認します",
      "- [オーナー] 2026-12-05T04:30:00Z 加藤",
      "  > 次の更新で直します",
      expect.stringMatching(/^- \[AI エージェント\] \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ Claude Code$/),
      "  > 直しました",
      "",
    ]);
  });

  test("status で絞り込む", async () => {
    const api = await startWithKey();
    const { counts } = await api.client("kato").thread.list({ status: "all" });
    const resolved = await (await api.agent("/agent/comments?status=resolved&lang=ja")).text();
    expect(resolved).toContain(`（解決済み ${counts.resolved}件）`);
    expect(headings(resolved)).toHaveLength(counts.resolved);
    const all = await (await api.agent("/agent/comments?status=all&lang=ja")).text();
    expect(headings(all)).toHaveLength(counts.open + counts.resolved);
  });

  test("page は、エンコードの有無と末尾の / によらず、同じページのコメントを返す", async () => {
    const api = await startWithKey();
    await api.client("kato").thread.create({
      pagePath: "/%E6%96%99%E9%87%91",
      pageOrigin: "http://localhost:4320",
      anchor: { version: 1, kind: "element", selector: "#x", text: "表", prefix: null, suffix: null },
      pageVersion: null,
      body: "日本語のパス",
    });
    for (const page of ["/料金", "/料金/", "/%E6%96%99%E9%87%91", "/%E6%96%99%E9%87%91/", "/料金?plan=team#faq"]) {
      const res = await api.agent(`/agent/comments?lang=ja&page=${encodeURIComponent(page)}`);
      const text = await res.text();
      expect(text.split("\n")[0]).toContain("（/%E6%96%99%E9%87%91、未解決 1件）");
      expect(text).toContain("  > 日本語のパス");
    }
    // As typed into a shell, without encoding.
    expect(await (await api.agent("/agent/comments?page=/料金")).text()).toContain("  > 日本語のパス");
    expect(await (await api.agent("/agent/comments?page=/no-such-page")).text()).toContain("No comments match");
    expect((await api.agent("/agent/comments?page=/[")).status).toBe(200);
  });

  test("page は、保存したパスのエスケープの書き方によらず、見出しのとおりでも、読めるとおりでも同じページを返す", async () => {
    const api = await startWithKey();
    const stored = [
      ...["/%e6%96%99%e9%87%91", "/tags/c%2B%2B", "/docs/c", "/docs/c++", "/a%2Cb", "/lang/c%23", "/100%25", "/70%OFF"],
      // Shift_JIS: 料金 and 事例, whose bytes are the same number of characters to a UTF-8 decoder.
      ...["/%97%BF%8B%E0", "/%8E%96%97%E1"],
      // A percent sign before hex digits, "#" in a name, what PagePath takes only with an escape, a slash at the end (as
      // an import may have), a shell's characters.
      ...["/a%2526b", "/lang/c", "/a%5Cb%00", "/imported/", "/pricing$(id)`id`\"'&status=all#a b"],
    ];
    for (const pagePath of stored) {
      await api.client("kato").thread.create({
        pagePath,
        pageOrigin: "http://localhost:4320",
        anchor: { version: 1, kind: "element", selector: "#x", text: "表", prefix: null, suffix: null },
        pageVersion: null,
        body: `保存したパス ${pagePath}`,
      });
    }
    const found = async (page: string) => {
      const text = await (await api.agent(`/agent/comments?lang=ja&page=${page}`)).text();
      return [
        text.split("\n")[0]?.match(/（(.*)、/)?.[1],
        [...text.matchAll(/ {2}> 保存したパス (.*)/g)].map((m) => m[1]),
      ];
    };
    const sections = (await (await api.agent("/agent/comments?lang=ja")).text()).split("\n## ");
    for (const pagePath of stored) {
      const heading = sections.find((one) => one.includes(`> 保存したパス ${pagePath}\n`))?.split(" — ")[0] ?? "";
      expect(await found(heading)).toEqual([heading, [pagePath]]);
      expect(await found(encodeURIComponent(heading))).toEqual([heading, [pagePath]]);
    }
    expect(await found("/imported")).toEqual(["/imported/", ["/imported/"]]);
    expect(await found("/料金/")).toEqual(["/%e6%96%99%e9%87%91", ["/%e6%96%99%e9%87%91"]]);
    expect(await found("/%E6%96%99%E9%87%91?plan=team")).toEqual(["/%e6%96%99%e9%87%91", ["/%e6%96%99%e9%87%91"]]);
    expect(await found("/tags/c++")).toEqual(["/tags/c%2B%2B", ["/tags/c%2B%2B"]]);
    expect(await found("/docs/c+")).toEqual(["/docs/c+", []]);
    // As encodeURI and Python's quote leave it: the escapes of the heading escaped, the slashes not.
    expect(await found("/%25e6%2596%2599%25e9%2587%2591")).toEqual(["/%e6%96%99%e9%87%91", ["/%e6%96%99%e9%87%91"]]);
  });

  test("page で指定した書き方と同じパスにゲストがコメントを作っても、そのページのコメントは隠れない", async () => {
    const api = await startWithKey();
    const comments = async (page: string) => {
      const text = await (await api.agent(`/agent/comments?lang=ja&page=${page}`)).text();
      return [...text.matchAll(/^ {2}> (.*)$/gm)].map((m) => m[1]);
    };
    const add = (who: "kato" | "tanaka", pagePath: string, body: string) =>
      api.client(who).thread.create({
        pagePath,
        pageOrigin: "http://localhost:4320",
        anchor: { version: 1, kind: "element", selector: "#x", text: "表", prefix: null, suffix: null },
        pageVersion: null,
        body,
      });
    const heading = "/%E6%96%99%E9%87%91";
    await add("kato", heading, "本来のコメント");
    await add("tanaka", heading.replaceAll("%", "%25"), "似たパスのコメント");
    await add("tanaka", "/料金?plan=team", "クエリの付いたパスのコメント");
    const ways = [heading, "/料金", encodeURIComponent(heading), "/料金?plan=team"];
    for (const page of [...ways, encodeURIComponent("/料金?plan=team")]) {
      expect(await comments(page)).toEqual(["本来のコメント"]);
    }
    // Named this way, either page may be meant: both answer, in the order of their paths.
    expect(await comments(heading.replaceAll("%", "%25"))).toEqual(["似たパスのコメント", "本来のコメント"]);
  });

  test("不正な値は VALIDATION。知らないパラメーターは無視する", async () => {
    const api = await startWithKey();
    for (const query of [
      "status=done",
      "status=",
      "lang=fr",
      "page=pricing",
      "page=//evil.example",
      "page=%2F%5Cevil",
      "page=%2F%2Fevil.example",
      `page=/${"a".repeat(3000)}`,
    ]) {
      const res = await api.agent(`/agent/comments?${query}`);
      expect([query, res.status, await reasonIn(res)]).toEqual([query, 400, "VALIDATION"]);
    }
    expect((await api.agent("/agent/comments?limit=5")).status).toBe(200);
  });
});

describe("POST /agent/comments/<ID>/replies", () => {
  test("返信をキーの名前で残し、201 でそのスレッドだけを返す", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    const res = await api.agent(`/agent/comments/${threadId}/replies?lang=ja`, {
      method: "POST",
      // What curl sends with --data-binary; the body is taken as it is all the same.
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "@home の `文言` を $(直した)\n50% & 100%\n",
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const text = await res.text();
    expect(text).toStartWith("## /pricing — 申し込みはこちら\n");
    expect(text).toEndWith(" Claude Code\n  > @home の `文言` を $(直した)\n  > 50% & 100%\n");
    expect(headings(text)).toHaveLength(1);

    const { thread } = await api.client("tanaka").thread.get({ id: threadId });
    expect(thread.comments.at(-1)).toMatchObject({
      authorName: "Claude Code",
      authorId: null,
      byAgent: true,
      body: "@home の `文言` を $(直した)\n50% & 100%",
    });
    expect(thread.comments[0]?.byAgent).toBe(false);
    expect(thread.updatedAt).toBe(thread.comments.at(-1)?.createdAt ?? "");
    const stored = api.db.select().from(t.comment).where(eq(t.comment.agentKeyId, api.agentKey.id)).all();
    expect(stored).toMatchObject([{ userId: null, authorName: "Claude Code" }]);
  });

  test("解決済みのスレッドにも返信でき、状態は変わらない。ないスレッドは THREAD_DELETED", async () => {
    const api = await startWithKey();
    const resolved = api.threadOn(...demo.homeFeatures);
    expect((await api.reply(resolved, "追記")).status).toBe(201);
    expect((await api.client("kato").thread.get({ id: resolved })).thread).toMatchObject({
      status: "resolved",
      resolvedBy: { name: "加藤" },
    });
    await api.client("kato").thread.delete({ threadId: resolved });
    const gone = await api.reply(resolved, "追記");
    expect([gone.status, await reasonIn(gone)]).toEqual([404, "THREAD_DELETED"]);
  });

  test("空、長すぎる、UTF-8 でない本文と、形の違う ID は VALIDATION", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    expect((await api.reply(threadId, "あ".repeat(5000))).status).toBe(201);
    const refused: [string, AgentBody][] = [
      [threadId, ""],
      [threadId, " \n "],
      [threadId, "あ".repeat(5001)],
      [threadId, new Uint8Array([0xe3, 0x81])],
      ["not-a-uuid", "本文"],
    ];
    for (const [id, body] of refused) {
      const res = await api.reply(id, body);
      expect([res.status, await reasonIn(res)]).toEqual([400, "VALIDATION"]);
    }
  });

  test("64KB を超える本文は、Content-Length がなくても、超えたところで読むのをやめて FILE_TOO_LARGE", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    const plain = await api.reply(threadId, "a".repeat(64 * 1024 + 1));
    expect([plain.status, await reasonIn(plain)]).toEqual([400, "FILE_TOO_LARGE"]);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(16 * 1024).fill(97));
      },
    });
    const streamed = await api.reply(threadId, endless);
    expect([streamed.status, await reasonIn(streamed)]).toEqual([400, "FILE_TOO_LARGE"]);
    expect(sent).toBeLessThan(10);
  });

  test("返信はキーごとに1分60回まで。人のコメントとも、別のキーとも、取得とも数を分ける", async () => {
    let clock = new Date("2026-12-10T01:00:00Z").getTime();
    const api = await startWithKey({ now: () => new Date(clock) });
    const threadId = api.threadOn(...demo.pricingButton);
    for (let i = 0; i < 60; i += 1) expect((await api.reply(threadId, `${i}`)).status).toBe(201);
    const over = await api.reply(threadId, "over");
    expect([over.status, await reasonIn(over)]).toEqual([429, "RATE_LIMITED"]);
    expect(api.lines.at(-1)).toMatchObject({ level: "warn", reason: "RATE_LIMITED", agentKeyId: api.agentKey.id });
    expect((await api.agent("/agent/comments")).status).toBe(200);
    const other = await api.owner.project.issueAgentKey({ name: "Claude Code" });
    const byOther = { headers: { Authorization: `Bearer ${other.key}` } };
    expect((await api.reply(threadId, "別のキー", byOther)).status).toBe(201);
    await api.client("kato").thread.reply({ threadId, body: "人の返信" });
    clock += 60_000;
    expect((await api.reply(threadId, "1分後")).status).toBe(201);
  });
});

describe("GET /agent/screenshots/<ID>.webp", () => {
  test("コメントしたときの画面を返す。ないスレッド、画面のないスレッド、形の違う ID は 404", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    const missing = `/agent/screenshots/${threadId}.webp`;
    for (const path of [
      missing,
      `/agent/screenshots/${Bun.randomUUIDv7()}.webp`,
      "/agent/screenshots/x.webp",
      `/agent/screenshots/${threadId}`,
      "/agent/screenshots/..%2Fwild-thread.sqlite",
    ]) {
      const res = await api.agent(path);
      expect([path, res.status, await res.text()]).toEqual([path, 404, "Not Found"]);
    }
    await api.client("kato").thread.uploadScreenshot({ threadId, image: webp(200) });
    const res = await api.agent(`/agent/screenshots/${threadId}.webp`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/webp");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await res.bytes()).toEqual(await webp(200).bytes());
  });
});

describe("エージェントのキー（02-01 の7章）", () => {
  test("発行したキーは一度だけ返し、保存するのはハッシュだけ。一覧は新しい順で、名前は重なってよい", async () => {
    const api = await startWithKey();
    expect(api.key).toMatch(/^wta_[A-Za-z0-9_-]{43}$/);
    const second = await api.owner.project.issueAgentKey({ name: " Claude Code " });
    expect(second.agentKey).toMatchObject({ name: "Claude Code", lastUsedAt: null });
    expect((await api.owner.project.get()).agentKeys).toEqual([second.agentKey, api.agentKey]);
    const rows = api.db.select().from(t.agentKey).all();
    expect(rows.map((row) => row.keyHash)).toEqual(
      [api.key, second.key].map((key) => createHash("sha256").update(key).digest("hex")),
    );
    expect(JSON.stringify(rows)).not.toContain(api.key);
    for (const name of ["", "  ", "a".repeat(41)]) {
      expect(await reasonOf(api.owner.project.issueAgentKey({ name }))).toBe("VALIDATION");
    }
  });

  test("ヘッダーがない、形が違う、知らない、削除したキーと、cookie、人のトークンは、どれも AGENT_KEY_INVALID", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    const removed = await api.owner.project.issueAgentKey({ name: "古いキー" });
    await api.owner.project.removeAgentKey({ id: removed.agentKey.id });
    const cookie = await api.signIn(demoUsers.kato.email, demoPassword);
    const refused: RequestInit["headers"][] = [
      {},
      { Authorization: api.key },
      { Authorization: `Basic ${api.key}` },
      { Authorization: `Bearer ${api.key}x` },
      { Authorization: `Bearer wta_${"A".repeat(43)}` },
      { Authorization: `Bearer ${removed.key}` },
      { Cookie: cookie, Origin: api.config.publicOrigin },
    ];
    const paths = [
      ["GET", "/agent/comments"],
      ["POST", `/agent/comments/${threadId}/replies`],
      ["GET", `/agent/screenshots/${threadId}.webp`],
      ["GET", "/agent/nothing"],
    ] as const;
    for (const [method, path] of paths) {
      const init = method === "POST" ? { method, body: "本文" } : { method };
      const answers = [
        ...(await Promise.all(refused.map((headers) => api.request(path, { ...init, headers })))),
        await api.request(path, { ...init, as: "kato" }),
      ];
      for (const res of answers) expect([res.status, await reasonIn(res)]).toEqual([401, "AGENT_KEY_INVALID"]);
    }
    expect(api.lines.at(-1)).toMatchObject({
      level: "warn",
      reason: "AGENT_KEY_INVALID",
      userId: null,
      agentKeyId: null,
    });
    expect((await api.client("kato").thread.get({ id: threadId })).thread.comments).toHaveLength(2);
  });

  test("キーは /agent のほかでは使えない", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    await api.client("kato").thread.uploadScreenshot({ threadId, image: webp() });
    const bearer = { Authorization: `Bearer ${api.key}` };
    // NOT_SIGNED_IN is Better Auth's own answer to the key; what /api/auth serves (sign-in, sign-out) reads no key.
    const asKey: ApiClient = api.client(null, bearer);
    expect(await reasonOf(asKey.thread.list({ status: "all" }))).toBe("NOT_SIGNED_IN");
    expect(await reasonOf(asKey.thread.resolve({ threadId }))).toBe("NOT_SIGNED_IN");
    expect(await reasonOf(asKey.project.get())).toBe("NOT_SIGNED_IN");
    const shot = await api.agent(`/screenshots/${threadId}.webp`);
    expect([shot.status, await reasonIn(shot)]).toEqual([401, "NOT_SIGNED_IN"]);
  });

  test("本文を受け取っている間に削除されたキーでは返信できない", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const answer = api.request(`/agent/comments/${threadId}/replies`, {
      method: "POST",
      headers: { Authorization: `Bearer ${api.key}` },
      body: readable,
    });
    await writer.write(new TextEncoder().encode("途中"));
    await api.owner.project.removeAgentKey({ id: api.agentKey.id });
    await writer.close();
    const res = await answer;
    expect([res.status, await reasonIn(res)]).toEqual([401, "AGENT_KEY_INVALID"]);
    expect((await api.client("kato").thread.get({ id: threadId })).thread.comments).toHaveLength(2);
  });

  test("本文が途中で切れた返信は VALIDATION で、保存しない", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode("途中")),
      pull: (controller) => controller.error(new Error("connection closed")),
    });
    const res = await api.agent(`/agent/comments/${threadId}/replies`, { method: "POST", body });
    expect([res.status, await reasonIn(res)]).toEqual([400, "VALIDATION"]);
    expect((await api.client("kato").thread.get({ id: threadId })).thread.comments).toHaveLength(2);
  });

  test("削除したキーは一覧から消え、書いた返信は「AI」のまま残る。知らない ID の削除は何もしない", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    await api.reply(threadId, "直しました");
    expect(await api.owner.project.removeAgentKey({ id: 999 })).toEqual({ ok: true });
    expect((await api.agent("/agent/comments")).status).toBe(200);
    expect(await api.owner.project.removeAgentKey({ id: api.agentKey.id })).toEqual({ ok: true });
    expect((await api.owner.project.get()).agentKeys).toEqual([]);
    expect((await api.agent("/agent/comments")).status).toBe(401);
    const { thread } = await api.client("kato").thread.get({ id: threadId });
    expect(thread.comments.at(-1)).toMatchObject({ authorName: "Claude Code", byAgent: true });
  });

  test("最終使用は、認証が通ったときに、多くて1分に1回記録する", async () => {
    let clock = new Date("2026-12-10T01:00:00Z").getTime();
    const api = await startWithKey({ now: () => new Date(clock) });
    const lastUsed = async () => (await api.client("kato").project.get()).agentKeys[0]?.lastUsedAt;
    expect(await lastUsed()).toBeNull();
    await api.agent("/agent/comments");
    expect(await lastUsed()).toBe("2026-12-10T01:00:00.000Z");
    clock += 59_000;
    await api.agent("/agent/comments");
    expect(await lastUsed()).toBe("2026-12-10T01:00:00.000Z");
    clock += 1_000;
    await api.agent("/agent/comments");
    expect(await lastUsed()).toBe("2026-12-10T01:01:00.000Z");
  });
});

describe("/agent のほかの決まり", () => {
  test("知らないパスとメソッドは 404 で、ほかと同じヘッダーを付ける", async () => {
    const api = await startWithKey();
    const threadId = api.threadOn(...demo.pricingButton);
    for (const [method, path] of [
      ["GET", "/agent/nothing"],
      ["GET", "/agent/comments/"],
      ["POST", "/agent/comments"],
      ["GET", `/agent/comments/${threadId}/replies`],
      ["DELETE", `/agent/comments/${threadId}`],
    ] as const) {
      const res = await api.agent(path, { method });
      expect([method, path, res.status, await res.text()]).toEqual([method, path, 404, "Not Found"]);
      expect(res.headers.get("X-Request-Id")).toMatch(uuidV7);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    }
    const refused = await api.request("/agent/comments");
    expect(refused.headers.get("X-Request-Id")).toBe((await plainErrorOf(refused)).data.requestId);
    expect(refused.headers.get("Cache-Control")).toBe("private, no-store");
  });

  test("サイトの URL に当てはまるオリジンにも CORS を許可しない", async () => {
    const api = await startWithKey();
    const Origin = "http://localhost:4320";
    const res = await api.agent("/agent/comments", { headers: { Origin } });
    const preflight = await api.request("/agent/comments", {
      method: "OPTIONS",
      headers: { Origin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization" },
    });
    for (const one of [res, preflight]) {
      expect([...one.headers.keys()].filter((name) => name.startsWith("access-control-"))).toEqual([]);
    }
    expect(preflight.status).toBe(401);
  });

  test("ログはキーの ID だけを持ち、キーも、コメントと返信の中身も残さない（DEBUG でも）", async () => {
    const api = await startWithKey({ logLevel: "debug" });
    const threadId = api.threadOn(...demo.pricingButton);
    await api.agent("/agent/comments?status=all");
    expect(api.lines.at(-1)).toEqual({
      time: expect.any(String),
      level: "info",
      event: "request",
      requestId: expect.stringMatching(uuidV7),
      procedure: "/agent/comments",
      userId: null,
      agentKeyId: api.agentKey.id,
      status: 200,
      code: null,
      reason: null,
      durationMs: expect.any(Number),
    });
    await api.reply(threadId, "body-to-find-in-the-log");
    await api.agent("/agent/nothing");
    await api.request("/agent/comments", { headers: { Authorization: `Bearer ${api.key}x` } });
    const issued = api.lines.find((l) => l.event === "procedure.io" && l.procedure === "project.issueAgentKey");
    expect(issued?.output).toMatchObject({ agentKey: { name: "Claude Code" }, key: "[redacted]" });
    const log = JSON.stringify(api.lines);
    expect(log).not.toContain(api.key);
    expect(log).not.toContain("body-to-find-in-the-log");
    expect(log).not.toContain(demo.pricingButton[1]);
  });

  test("エクスポートでは、エージェントの返信も名前だけになる", async () => {
    const api = await startWithKey();
    await api.reply(api.threadOn(...demo.pricingButton), "直しました");
    const owner = api.client("kato");
    const { markdown } = await owner.transfer.exportMarkdown({ status: "all", locale: "ja", timeZone: "Asia/Tokyo" });
    expect(markdown).toMatch(/\n- Claude Code（[^）]+）: 直しました\n/);
    const { json } = await owner.transfer.exportJson({ status: "all" });
    const reply = json.threads.flatMap((one) => one.comments).find((c) => c.authorName === "Claude Code");
    expect(Object.keys(reply ?? {}).sort()).toEqual(["authorName", "body", "createdAt", "id"]);
  });

  test("ローカルでは、この PC の確認、NOT_SET_UP、LOCAL_MODE の順に返し、キーは見ない", async () => {
    const api = start({ mode: "local" });
    const Host = "localhost:4310";
    const Origin = "http://localhost:4310";
    const get = async (headers: Record<string, string>) => {
      const res = await api.request("/agent/comments", { headers });
      return [res.status, await reasonIn(res)];
    };
    const post = async (headers: Record<string, string>) =>
      reasonIn(
        await api.request(`/agent/comments/${Bun.randomUUIDv7()}/replies`, { method: "POST", headers, body: "本文" }),
      );
    expect(await get({ Host: "evil.example" })).toEqual([403, "LOCAL_ONLY"]);
    const refused = await api.request("/agent/comments", { headers: { Host: "evil.example" } });
    expect(refused.headers.get("Cache-Control")).toBe("private, no-store");
    expect(refused.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await get({ Host })).toEqual([403, "NOT_SET_UP"]);
    const admin = api.client(null, { Host, Origin });
    await admin.auth.setupLocal({ projectName: "サイト", name: "加藤" });
    expect((await get({ Host }))[1]).toBe("LOCAL_MODE");
    expect(await post({ Host })).toBe("LOCAL_ONLY");
    expect(await post({ Host, Origin })).toBe("LOCAL_MODE");
    expect((await admin.project.get()).agentKeys).toEqual([]);
    const issue = await api.request("/rpc/project/issueAgentKey", {
      method: "POST",
      headers: { Host, Origin, "Content-Type": "application/json" },
      body: JSON.stringify({ json: { name: "Claude Code" } }),
    });
    expect((await rpcErrorOf(issue)).data.reason).toBe("LOCAL_MODE");
  });
});
