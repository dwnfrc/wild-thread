// The local mode (ADR-024): no sign-in, the owner for every request, and requests from this PC only.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import {
  type ApiClient,
  plainErrorOf,
  reasonOf,
  rejection,
  rpcErrorOf,
  useApiTestResources,
  webp,
} from "./api-test-support";
import { localOwnerEmail } from "./auth/users";
import { type Config, databasePath } from "./config";
import { applyMigrations, openDatabase, repoMigrationsFolder } from "./db/client";
import * as t from "./db/schema";
import { assertProjectMode } from "./mode";
import type { Router } from "./rpc/router";
import { testExtensionId, useTestResources } from "./test-support";

const { start } = useApiTestResources();
const { tempDataDir } = useTestResources();

/** What a browser on this PC sends from the admin. */
const fromAdmin = { Host: "localhost:4310", Origin: "http://localhost:4310" };

const anchor = { version: 1, kind: "element", selector: "#cta", text: "申し込み", prefix: null, suffix: null } as const;

function startLocal(options: { setUp?: boolean } = {}) {
  const api = start({ mode: "local" });
  const admin = api.client(null, fromAdmin);
  const ready =
    options.setUp === false ? Promise.resolve() : admin.auth.setupLocal({ projectName: "サイト", name: "加藤" });
  return { ...api, admin, ready };
}

const post = (path: string, headers: Record<string, string>, json: unknown = {}) => ({
  path,
  init: {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ json }),
  },
});

describe("はじめる（auth.setupLocal）", () => {
  test("はじめる前は site.check と setupLocal のほかは NOT_SET_UP", async () => {
    const api = startLocal({ setUp: false });
    expect(await api.admin.site.check()).toMatchObject({ mode: "local", needsSetup: true, projectName: null });
    expect(await reasonOf(api.admin.thread.list({ status: "all" }))).toBe("NOT_SET_UP");
    expect(await reasonOf(api.admin.auth.me())).toBe("NOT_SET_UP");
    expect(await reasonOf(api.admin.project.get())).toBe("NOT_SET_UP");
    expect(
      await reasonOf(api.admin.auth.join({ token: "x", name: "n", email: "a@example.com", password: "long-enough" })),
    ).toBe("NOT_SET_UP");
    const shot = await api.request(`/screenshots/${Bun.randomUUIDv7()}.webp`, { headers: { Host: "localhost:4310" } });
    expect(shot.status).toBe(403);
    expect((await plainErrorOf(shot)).data.reason).toBe("NOT_SET_UP");
  });

  test("プロジェクト名と名前ではじめ、パスワードのないオーナーになる。2回目は ALREADY_SET_UP", async () => {
    const api = startLocal({ setUp: false });
    expect(await reasonOf(api.admin.auth.setupLocal({ name: "加藤" }))).toBe("VALIDATION");
    const { user } = await api.admin.auth.setupLocal({ projectName: " サイト ", name: " 加藤 " });
    expect(user).toMatchObject({ name: "加藤", email: localOwnerEmail, role: "owner" });
    expect(api.db.select().from(t.account).all()).toEqual([]);
    expect(api.db.select().from(t.project).get()).toMatchObject({ name: "サイト", mode: "local" });
    expect(await api.admin.site.check()).toMatchObject({ needsSetup: false, projectName: "サイト" });
    expect(await reasonOf(api.admin.auth.setupLocal({ projectName: "別", name: "佐藤" }))).toBe("ALREADY_SET_UP");
  });

  test("リポジトリに project.json があれば、その名前ではじめ、渡した projectName は使わない", async () => {
    const api = startLocal({ setUp: false });
    const projectJson = '{ "format": "wild-thread/v1", "name": "先にある" }';
    writeFileSync(join(api.config.dataDir, "project.json"), projectJson);
    expect(await api.admin.site.check()).toMatchObject({ needsSetup: true, projectName: "先にある" });
    await api.admin.auth.setupLocal({ projectName: "別", name: "佐藤" });
    expect(api.db.select({ name: t.project.name }).from(t.project).get()).toEqual({ name: "先にある" });
    expect(readFileSync(join(api.config.dataDir, "project.json"), "utf8")).toBe(projectJson);
  });
});

/**
 * What a call needs that only a set-up server can make. Before はじめる the ids are made up, so that the procedure
 * itself is what answers NOT_SET_UP.
 */
type Needs = { threadId: () => Promise<string>; urlId: () => Promise<number> };
/** "通る" passes as the owner; anything else is the reason every call gets. */
type LocalRow = {
  call: (c: ApiClient, needs: Needs) => Promise<unknown>;
  setUp: "通る" | "LOCAL_MODE" | "ALREADY_SET_UP";
};

const createOn = (c: ApiClient) =>
  c.thread.create({
    pagePath: "/pricing",
    pageOrigin: "http://localhost:5173",
    anchor,
    pageVersion: null,
    body: "文言",
  });
const madeUp: Needs = { threadId: async () => crypto.randomUUID(), urlId: async () => 1 };
const madeBy = (c: ApiClient): Needs => ({
  threadId: async () => (await createOn(c)).thread.id,
  urlId: async () => (await c.project.addUrl({ url: "http://localhost:8081" })).id,
});

/**
 * The local mode's column of the permission matrix (02-01, section 7): every procedure as the owner or LOCAL_MODE. The
 * mapped type makes a procedure missing here a type error.
 */
const localCalls: { [N in keyof Router]: { [P in keyof Router[N]]: LocalRow } } = {
  site: { check: { call: (c) => c.site.check(), setUp: "通る" } },
  auth: {
    lookupInvite: { call: (c) => c.auth.lookupInvite({ token: "x" }), setUp: "LOCAL_MODE" },
    join: {
      call: (c) => c.auth.join({ token: "x", name: "n", email: "a@example.com", password: "long-enough" }),
      setUp: "LOCAL_MODE",
    },
    setup: {
      call: (c) => c.auth.setup({ projectName: "p", name: "n", email: "a@example.com", password: "long-enough" }),
      setUp: "LOCAL_MODE",
    },
    setupLocal: { call: (c) => c.auth.setupLocal({ projectName: "p", name: "n" }), setUp: "ALREADY_SET_UP" },
    exchangeCode: { call: (c) => c.auth.exchangeCode({ code: "x" }), setUp: "LOCAL_MODE" },
    me: { call: (c) => c.auth.me(), setUp: "通る" },
    createLoginCode: {
      call: (c) => c.auth.createLoginCode({ returnTo: "http://localhost:5173/" }),
      setUp: "LOCAL_MODE",
    },
  },
  project: {
    get: { call: (c) => c.project.get(), setUp: "通る" },
    rename: { call: (c) => c.project.rename({ name: "サイト改修" }), setUp: "通る" },
    addUrl: { call: (c) => c.project.addUrl({ url: "http://localhost:8080" }), setUp: "通る" },
    removeUrl: { call: async (c, n) => c.project.removeUrl({ id: await n.urlId() }), setUp: "通る" },
    reissueInvite: { call: (c) => c.project.reissueInvite({ role: "guest" }), setUp: "LOCAL_MODE" },
    removeMember: { call: (c) => c.project.removeMember({ userId: "x" }), setUp: "LOCAL_MODE" },
    issueAgentKey: { call: (c) => c.project.issueAgentKey({ name: "Claude Code" }), setUp: "LOCAL_MODE" },
    removeAgentKey: { call: (c) => c.project.removeAgentKey({ id: 1 }), setUp: "LOCAL_MODE" },
  },
  thread: {
    listForPage: { call: (c) => c.thread.listForPage({ pagePath: "/pricing" }), setUp: "通る" },
    list: { call: (c) => c.thread.list({ status: "all" }), setUp: "通る" },
    get: { call: async (c, n) => c.thread.get({ id: await n.threadId() }), setUp: "通る" },
    create: { call: (c) => createOn(c), setUp: "通る" },
    uploadScreenshot: {
      call: async (c, n) => c.thread.uploadScreenshot({ threadId: await n.threadId(), image: webp() }),
      setUp: "通る",
    },
    reply: { call: async (c, n) => c.thread.reply({ threadId: await n.threadId(), body: "返信" }), setUp: "通る" },
    resolve: { call: async (c, n) => c.thread.resolve({ threadId: await n.threadId() }), setUp: "通る" },
    // Reopened after resolving it, where a thread exists; before はじめる, the made-up id goes straight in.
    reopen: {
      call: async (c, n) => {
        const threadId = await n.threadId();
        if (n !== madeUp) await c.thread.resolve({ threadId });
        return c.thread.reopen({ threadId });
      },
      setUp: "通る",
    },
    delete: { call: async (c, n) => c.thread.delete({ threadId: await n.threadId() }), setUp: "通る" },
    reportAnchors: {
      call: async (c, n) => c.thread.reportAnchors({ results: [{ threadId: await n.threadId(), status: "found" }] }),
      setUp: "通る",
    },
  },
  transfer: {
    exportMarkdown: {
      call: (c) => c.transfer.exportMarkdown({ status: "all", locale: "ja", timeZone: "Asia/Tokyo" }),
      setUp: "通る",
    },
    exportJson: { call: (c) => c.transfer.exportJson({ status: "all" }), setUp: "通る" },
    importJson: {
      call: (c) =>
        c.transfer.importJson({
          file: new File([JSON.stringify({ format: "wild-thread/v1", threads: [] })], "import.json", {
            type: "application/json",
          }),
        }),
      setUp: "通る",
    },
  },
};

describe("ローカルの列（02-01 の7章）", () => {
  for (const [namespace, procedures] of Object.entries(localCalls)) {
    for (const [name, { call, setUp }] of Object.entries(procedures as Record<string, LocalRow>)) {
      const before = namespace === "site" || name === "setupLocal" ? "通る" : "NOT_SET_UP";
      test(`${namespace}.${name}：はじめる前は ${before}、はじめたあとは ${setUp}`, async () => {
        const api = startLocal({ setUp: false });
        const first = call(api.admin, madeUp);
        if (before === "通る") await first;
        else expect(await reasonOf(first)).toBe(before);

        const set = startLocal();
        await set.ready;
        const then = call(set.admin, madeBy(set.admin));
        if (setUp === "通る") await then;
        else expect(await reasonOf(then)).toBe(setUp);
      });
    }
  }

  test("ほかの人のファイルから来たスレッドにも、スクリーンショットを付けられる（書いた人の確かめをしない）", async () => {
    const api = startLocal();
    await api.ready;
    if (!api.local) throw new Error("a local server without LocalSync");
    const threadId = crypto.randomUUID();
    const commentId = crypto.randomUUID();
    const put = (rel: string, value: unknown) => {
      const path = join(api.config.dataDir, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    };
    put(`threads/${threadId}/comments/${commentId}.json`, {
      format: "wild-thread/v1",
      id: commentId,
      authorName: "佐藤",
      body: "ほかの PC から",
      createdAt: "2026-12-10T10:00:00+09:00",
    });
    put(`threads/${threadId}/thread.json`, {
      format: "wild-thread/v1",
      id: threadId,
      pagePath: "/pricing",
      anchor,
      pageVersion: null,
      firstCommentId: commentId,
      createdAt: "2026-12-10T10:00:00+09:00",
    });
    await api.local.scan();
    expect((await api.admin.thread.get({ id: threadId })).thread.comments[0]?.authorName).toBe("佐藤");

    expect(await api.admin.thread.uploadScreenshot({ threadId, image: webp() })).toEqual({ ok: true });
    const shot = await api.request(`/screenshots/${threadId}.webp`, { headers: { Host: "localhost:4310" } });
    expect(shot.status).toBe(200);
  });
});

describe("ログインなしでオーナーとして扱う", () => {
  test("資格情報なしで、オーナーのすべての操作ができる。行は名前だけを持つ（ADR-025）", async () => {
    const api = startLocal();
    await api.ready;
    expect((await api.admin.auth.me()).user).toMatchObject({ name: "加藤", role: "owner" });
    const { thread } = await api.admin.thread.create({
      pagePath: "/pricing",
      pageOrigin: "http://localhost:5173",
      anchor,
      pageVersion: null,
      body: "文言",
    });
    expect(thread.comments[0]).toMatchObject({ authorName: "加藤", authorId: null });
    await api.admin.thread.uploadScreenshot({ threadId: thread.id, image: webp() });
    const reply = await api.admin.thread.reply({ threadId: thread.id, body: "返信" });
    expect(reply.comment.authorId).toBeNull();
    const resolved = await api.admin.thread.resolve({ threadId: thread.id });
    expect(resolved.thread.resolvedBy).toEqual({ id: null, name: "加藤" });
    expect(api.db.select().from(t.thread).get()).toMatchObject({ createdBy: null, resolvedBy: null });
    expect((await api.admin.transfer.exportJson({ status: "all" })).json.threads).toHaveLength(1);
    await api.admin.project.rename({ name: "サイト改修" });

    const project = await api.admin.project.get();
    expect(project.invites).toEqual([]);
    expect(project.members).toEqual([expect.objectContaining({ name: "加藤", role: "owner" })]);
    expect(api.db.select().from(t.inviteLink).all()).toEqual([]);
    await api.admin.thread.delete({ threadId: thread.id });
  });

  test("ローカルで使えない手続きは LOCAL_MODE", async () => {
    const api = startLocal();
    await api.ready;
    const c = api.admin;
    for (const [name, call] of [
      ["lookupInvite", () => c.auth.lookupInvite({ token: "x" })],
      ["join", () => c.auth.join({ token: "x", name: "n", email: "a@example.com", password: "long-enough" })],
      ["setup", () => c.auth.setup({ projectName: "p", name: "n", email: "a@example.com", password: "long-enough" })],
      ["createLoginCode", () => c.auth.createLoginCode({ returnTo: "http://localhost:5173/" })],
      ["exchangeCode", () => c.auth.exchangeCode({ code: "x" })],
      ["reissueInvite", () => c.project.reissueInvite({ role: "guest" })],
      ["removeMember", () => c.project.removeMember({ userId: "x" })],
    ] as const) {
      const error = await rejection(call());
      expect([name, error.status, error.data.reason]).toEqual([name, 403, "LOCAL_MODE"]);
    }
    for (const path of ["/api/auth/sign-in/email", "/api/auth/get-session"]) {
      const res = await api.request(path, { method: "POST", headers: fromAdmin });
      expect([path, res.status]).toEqual([path, 404]);
    }
  });

  test("コメントしたページのオリジンを、その PC のものだけ、サーバー自身を除いてサイトの URL に加える", async () => {
    const api = startLocal();
    await api.ready;
    const create = (pageOrigin: string) =>
      api.admin.thread.create({ pagePath: "/", pageOrigin, anchor, pageVersion: null, body: "b" });
    for (const origin of [
      "http://localhost:5173",
      "http://localhost:5173",
      "http://127.0.0.1:3000",
      "http://localhost:4310",
      "https://staging.example.com",
      "http://localhost.example.com",
    ]) {
      await create(origin);
    }
    expect((await api.admin.site.check()).siteUrls).toEqual(["http://localhost:5173", "http://127.0.0.1:3000"]);
  });

  test("project.addUrl は、その PC のオリジンだけを受ける", async () => {
    const api = startLocal();
    await api.ready;
    expect(await api.admin.project.addUrl({ url: "http://[::1]:8080/path" })).toMatchObject({
      url: "http://[::1]:8080",
    });
    for (const url of ["https://staging.example.com", "http://localhost.example.com", "https://*-x.vercel.app"]) {
      expect([url, await reasonOf(api.admin.project.addUrl({ url }))]).toEqual([url, "INVALID_URL"]);
    }
  });
});

describe("その PC からの要求だけを受け付ける（Host と Origin）", () => {
  test("Host が手元でなければ 403（LOCAL_ONLY）。/rpc は oRPC の形、ほかは素の形で返し、WARN を出す", async () => {
    const api = startLocal();
    await api.ready;
    for (const host of ["localhost.example.com:4310", "127.0.0.1.nip.io:4310", "evil.example"]) {
      const rpc = post("/rpc/thread/list", { Host: host, Origin: "http://localhost:4310" }, { status: "all" });
      const res = await api.request(rpc.path, rpc.init);
      expect([host, res.status]).toEqual([host, 403]);
      expect((await rpcErrorOf(res)).data.reason).toBe("LOCAL_ONLY");
      const health = await api.request("/healthz", { headers: { Host: host } });
      expect(health.status).toBe(403);
      expect((await plainErrorOf(health)).data.reason).toBe("LOCAL_ONLY");
    }
    expect(api.lines.at(-1)).toMatchObject({ level: "warn", event: "request", status: 403, reason: "LOCAL_ONLY" });
  });

  test("Origin が、その PC のオリジン、サーバー自身、許した拡張機能のどれでもなければ 403", async () => {
    const api = startLocal();
    await api.ready;
    const call = (origin: string) => {
      const rpc = post("/rpc/thread/list", { Host: "localhost:4310", Origin: origin }, { status: "all" });
      return api.request(rpc.path, rpc.init);
    };
    for (const origin of [
      "http://localhost.example.com",
      "http://127.0.0.1.nip.io",
      "null",
      "https://evil.example",
      "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba",
    ]) {
      const res = await call(origin);
      expect([origin, res.status, (await rpcErrorOf(res)).data.reason]).toEqual([origin, 403, "LOCAL_ONLY"]);
    }
    for (const origin of [
      "http://localhost:4310",
      "http://localhost:5173",
      "https://localhost:5173",
      "http://127.0.0.1:8080",
      "http://[::1]:3000",
      `chrome-extension://${testExtensionId}`,
    ]) {
      expect([origin, (await call(origin)).status]).toEqual([origin, 200]);
    }
  });

  test("Origin のない POST は 403。GET と HEAD は Origin なしでも通る", async () => {
    const api = startLocal();
    await api.ready;
    const rpc = post("/rpc/site/check", { Host: "localhost:4310" });
    const res = await api.request(rpc.path, rpc.init);
    expect(res.status).toBe(403);
    expect((await rpcErrorOf(res)).data.reason).toBe("LOCAL_ONLY");
    for (const path of ["/healthz", "/comments"]) {
      expect([path, (await api.request(path, { headers: { Host: "localhost:4310" } })).status]).toEqual([path, 200]);
    }
  });

  test("CORS は、その PC のオリジンにだけ、資格情報なしで許す（site.check も）", async () => {
    const api = startLocal();
    await api.ready;
    for (const path of ["/rpc/site/check", "/rpc/thread/list"]) {
      const pre = await api.request(path, {
        method: "OPTIONS",
        headers: { Host: "localhost:4310", Origin: "http://localhost:5173", "Access-Control-Request-Method": "POST" },
      });
      expect([path, pre.status]).toEqual([path, 204]);
      expect(pre.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:5173");
      expect(pre.headers.get("Vary")).toBe("Origin");
      expect(pre.headers.has("Access-Control-Allow-Credentials")).toBe(false);
    }
    const ownOrigin = await api.request("/rpc/site/check", { method: "POST", headers: fromAdmin });
    expect(ownOrigin.headers.has("Access-Control-Allow-Origin")).toBe(false);
  });

  test("管理画面の HTML は、ローカルでも iframe の中で開けない", async () => {
    const api = startLocal({ setUp: false });
    const res = await api.request("/setup", { headers: { Host: "localhost:4310" } });
    expect(res.headers.get("Content-Security-Policy")).toBe("frame-ancestors 'none'");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });
});

describe("動き方の食い違い（ADR-024）", () => {
  const setUpAs = (config: Pick<Config, "mode" | "dataDir">, mode: "shared" | "local") => {
    const db = openDatabase(databasePath(config));
    applyMigrations(db, repoMigrationsFolder);
    db.insert(t.project).values({ id: 1, name: "p", mode }).run();
    return db;
  };

  test("はじめた動き方と WILD_THREAD_MODE が違えば、理由を付けて止める", () => {
    const dataDir = tempDataDir();
    const db = setUpAs({ mode: "local", dataDir }, "shared");
    expect(() => assertProjectMode(db, "local")).toThrow("this data was set up as shared");
    expect(() => assertProjectMode(db, "shared")).not.toThrow();
    db.update(t.project).set({ mode: "local" }).where(eq(t.project.id, 1)).run();
    expect(() => assertProjectMode(db, "local")).not.toThrow();
    db.$client.close();
  });

  test("サーバーは起動せず、server.start_failed を出して終わる", async () => {
    const dataDir = tempDataDir();
    setUpAs({ mode: "local", dataDir }, "shared").$client.close();
    const proc = Bun.spawn(["bun", join(import.meta.dir, "index.ts")], {
      env: { ...process.env, WILD_THREAD_MODE: "local", DATA_DIR: dataDir, PORT: "45931", LOG_LEVEL: "info" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const code = await proc.exited;
    const out = await new Response(proc.stdout).text();
    expect(code).toBe(1);
    expect(out).toContain('"event":"server.start_failed"');
    expect(out).toContain("WILD_THREAD_MODE is local");
  });
});
