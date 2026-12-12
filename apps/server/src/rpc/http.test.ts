// /rpc and /screenshots as a browser sees them: error bodies, request IDs, logs and CORS.
import { describe, expect, test } from "bun:test";
import { importMaxBytes } from "@wild-thread/contract";
import { demo, plainErrorOf, rejection, rpcErrorOf, useApiTestResources, webp } from "../api-test-support";
import { redact } from "../request-log";
import { apiError } from "./errors";

const { start } = useApiTestResources();

const uuidV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A call in oRPC's RPC protocol, as the client sends it. */
const rpcBody = (json: unknown) => JSON.stringify({ json });

describe("エラーの形と requestId（02-01 の8章）", () => {
  test("ORPCError の形で、data に reason と UUID v7 の requestId を入れ、X-Request-Id にも同じ ID を入れる", async () => {
    const api = start();
    const res = await api.request("/rpc/thread/get", {
      method: "POST",
      as: "kato",
      headers: { "Content-Type": "application/json" },
      body: rpcBody({ id: "not-a-uuid" }),
    });
    expect(res.status).toBe(400);
    const json = await rpcErrorOf(res);
    expect(json).toEqual({
      defined: true,
      code: "BAD_REQUEST",
      status: 400,
      message: expect.stringContaining("id"),
      data: { reason: "VALIDATION", requestId: expect.stringMatching(uuidV7) },
    });
    expect(res.headers.get("X-Request-Id")).toBe(json.data.requestId);
  });

  test("成功した応答にも X-Request-Id を入れ、要求ごとに違う", async () => {
    const api = start();
    const call = () => api.request("/rpc/site/check", { method: "POST" });
    const [a, b] = [await call(), await call()];
    expect(a.status).toBe(200);
    expect(a.headers.get("X-Request-Id")).toMatch(uuidV7);
    expect(a.headers.get("X-Request-Id")).not.toBe(b.headers.get("X-Request-Id"));
  });

  test("想定外のエラーは UNEXPECTED で、中身を返さず、スタックつきの ERROR のログを出す", async () => {
    const api = start();
    api.db.$client.exec("ALTER TABLE thread RENAME TO thread_gone");
    const error = await rejection(api.client("kato").thread.list({ status: "all" }));
    expect(error).toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      status: 500,
      message: "unexpected error",
      data: { reason: "UNEXPECTED" },
    });
    const line = api.lines.find((l) => l.event === "request" && l.status === 500);
    expect(line).toMatchObject({ level: "error", procedure: "thread.list", reason: "UNEXPECTED" });
    expect(JSON.stringify(line?.error)).toContain("stack");
  });

  test("DB への書き込みの失敗をログに出すとき、書こうとした値（新しい招待のトークン）は出さない", async () => {
    const api = start();
    api.db.$client.exec(
      "CREATE TRIGGER no_invites BEFORE INSERT ON invite_link BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    expect((await rejection(api.client("kato").project.reissueInvite({ role: "guest" }))).data.reason).toBe(
      "UNEXPECTED",
    );
    const line = JSON.stringify(api.lines.find((l) => l.level === "error"));
    expect(line).toContain("refused");
    expect(line).not.toMatch(/[A-Za-z0-9_-]{43}/);
  });

  test("認証の失敗も同じ形で返し、ログに出す。誰でも呼べる手続きは認証を試さない", async () => {
    let calls = 0;
    const api = start({
      authenticate: async () => {
        calls += 1;
        throw apiError("ACCOUNT_REMOVED", "removed");
      },
    });
    expect(await api.client(null).site.check()).toMatchObject({ server: "wild-thread" });
    expect(calls).toBe(0);
    const error = await rejection(api.client(null).thread.list({ status: "all" }));
    expect(error).toMatchObject({ status: 401, defined: true, data: { reason: "ACCOUNT_REMOVED" } });
    expect(api.lines.at(-1)).toMatchObject({ event: "request", status: 401, reason: "ACCOUNT_REMOVED" });

    const broken = start({
      authenticate: async () => {
        throw new Error("session store is down");
      },
    });
    expect((await rejection(broken.client(null).thread.list({ status: "all" }))).data.reason).toBe("UNEXPECTED");
    const shot = await broken.request(`/screenshots/${Bun.randomUUIDv7()}.webp`);
    expect(shot.status).toBe(500);
    expect((await plainErrorOf(shot)).data.reason).toBe("UNEXPECTED");
    expect(broken.lines.at(-1)).toMatchObject({ level: "error", procedure: expect.stringMatching(/^\/screenshots\//) });
  });

  test("壊れた本文は VALIDATION、本文の上限を超えれば FILE_TOO_LARGE", async () => {
    const api = start();
    const malformed = await api.request("/rpc/thread/list", {
      method: "POST",
      as: "kato",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });
    expect((await rpcErrorOf(malformed)).data.reason).toBe("VALIDATION");
    const huge = await api.request("/rpc/transfer/importJson", {
      method: "POST",
      as: "kato",
      headers: { "Content-Type": "application/json" },
      body: rpcBody({ padding: "x".repeat(importMaxBytes + 128 * 1024) }),
    });
    expect(huge.status).toBe(400);
    expect((await rpcErrorOf(huge)).data.reason).toBe("FILE_TOO_LARGE");
  });

  test("/rpc は POST だけを受け、知らない手続きは 404", async () => {
    const api = start();
    expect((await api.request("/rpc/site/check")).status).toBe(404);
    const unknown = await api.request("/rpc/site/nothing", { method: "POST" });
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get("X-Request-Id")).toMatch(uuidV7);
  });
});

describe("ログ（02-01 の11章）", () => {
  test("要求ごとに1行、決まった項目で出す。レート制限は WARN", async () => {
    const api = start({ now: () => new Date("2026-12-10T01:00:00Z") });
    const kato = api.client("kato");
    const threadId = api.threadOn(...demo.pricingButton);
    await kato.thread.get({ id: threadId });
    const ok = api.lines.find((l) => l.event === "request" && l.procedure === "thread.get");
    expect(ok).toEqual({
      time: expect.any(String),
      level: "info",
      event: "request",
      requestId: expect.stringMatching(uuidV7),
      procedure: "thread.get",
      userId: api.idOf("kato"),
      status: 200,
      code: null,
      reason: null,
      durationMs: expect.any(Number),
    });

    await rejection(api.client(null).thread.get({ id: threadId }));
    expect(api.lines.at(-1)).toMatchObject({
      level: "info",
      status: 401,
      code: "UNAUTHORIZED",
      reason: "NOT_SIGNED_IN",
    });

    for (let i = 0; i < 60; i += 1) await kato.thread.reply({ threadId, body: `${i}` });
    await rejection(kato.thread.reply({ threadId, body: "over" }));
    expect(api.lines.at(-1)).toMatchObject({ level: "warn", status: 429, reason: "RATE_LIMITED" });
  });

  test("reportAnchors は、ページごとに anchors.reported を INFO で出す", async () => {
    const api = start();
    await api.client("sato").thread.reportAnchors({
      results: [
        { threadId: api.threadOn(...demo.pricingButton), status: "found" },
        { threadId: api.threadOn(...demo.pricingTable), status: "found" },
        { threadId: api.threadOn(...demo.pricingDiscount), status: "lost" },
        { threadId: api.threadOn(...demo.homeHeading), status: "lost" },
      ],
    });
    const reported = api.lines.filter((l) => l.event === "anchors.reported");
    expect(reported).toEqual([
      expect.objectContaining({ level: "info", pagePath: "/pricing", found: 2, lost: 1, userId: api.idOf("sato") }),
      expect.objectContaining({ level: "info", pagePath: "/", found: 0, lost: 1 }),
    ]);
  });

  test("入出力の中身は DEBUG にだけ出し、パスワード、トークン、コードは伏せる", async () => {
    const body = "body-to-find-in-the-log";
    const create = (api: ReturnType<typeof start>) =>
      api.client("kato").thread.create({
        pagePath: "/",
        pageOrigin: "http://localhost:4320",
        anchor: { version: 1, kind: "element", selector: "#x", text: "", prefix: null, suffix: null },
        pageVersion: null,
        body,
      });
    const info = start({ logLevel: "info" });
    await create(info);
    expect(JSON.stringify(info.lines)).not.toContain(body);

    const debug = start({ logLevel: "debug" });
    const { thread } = await create(debug);
    expect(debug.lines).toContainEqual(
      expect.objectContaining({
        level: "debug",
        event: "procedure.io",
        procedure: "thread.create",
        input: expect.objectContaining({ body }),
        output: { thread: expect.objectContaining({ id: thread.id }) },
      }),
    );
  });

  test("DEBUG に出す前に、秘密の項目を伏せ、ファイルは名前と大きさにする", () => {
    const file = new File([new Uint8Array(5)], "shot.webp", { type: "image/webp" });
    expect(
      redact({
        email: "a@example.com",
        password: "pw",
        nested: [{ token: "t", code: "c", redirectTo: "u" }],
        invite: { role: "guest", url: "http://localhost:4310/invite/AbC_d-123?x=1" },
        file,
      }),
    ).toEqual({
      email: "a@example.com",
      password: "[redacted]",
      nested: [{ token: "[redacted]", code: "[redacted]", redirectTo: "[redacted]" }],
      invite: { role: "guest", url: "http://localhost:4310/invite/[redacted]?x=1" },
      file: { file: "shot.webp", type: "image/webp", size: 5 },
    });
  });

  test("DEBUG の行に招待リンクのトークンを出さない", async () => {
    const api = start({ logLevel: "debug" });
    const { invites } = await api.client("kato").project.get();
    const token = invites[0]?.url.split("/invite/")[1] ?? "?";
    expect(api.lines).toContainEqual(expect.objectContaining({ event: "procedure.io", procedure: "project.get" }));
    expect(JSON.stringify(api.lines)).not.toContain(token);
  });
});

describe("CORS（02-01 の7章、ADR-020）", () => {
  const preflight = (origin: string) => ({
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });

  test("site.check と /assets/fonts/* は、どのオリジンにも資格情報なしで許す", async () => {
    const api = start();
    const pre = await api.request("/rpc/site/check", preflight("https://evil.example"));
    expect(pre.status).toBe(204);
    expect(pre.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(pre.headers.get("Access-Control-Allow-Methods")).toBe("POST");
    const call = await api.request("/rpc/site/check", { method: "POST", headers: { Origin: "https://evil.example" } });
    expect(call.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const font = await api.request("/assets/fonts/wt-inter-latin.woff2", {
      headers: { Origin: "https://evil.example" },
    });
    expect(font.headers.get("Access-Control-Allow-Origin")).toBe("*");
    for (const res of [pre, call, font]) expect(res.headers.has("Access-Control-Allow-Credentials")).toBe(false);
  });

  test("ほかの /rpc は、サイトの URL に当てはまるオリジンにだけ許す（* も含む）", async () => {
    const api = start();
    for (const origin of ["http://localhost:4320", "https://staging.example.com", "https://pr-7-myteam.vercel.app"]) {
      const pre = await api.request("/rpc/thread/list", preflight(origin));
      expect(pre.status).toBe(204);
      expect(pre.headers.get("Access-Control-Allow-Origin")).toBe(origin);
      expect(pre.headers.get("Access-Control-Allow-Headers")).toBe("Authorization, Content-Type");
      expect(pre.headers.get("Access-Control-Expose-Headers")).toBe("X-Request-Id");
      expect(pre.headers.get("Vary")).toBe("Origin");
      expect(pre.headers.has("Access-Control-Allow-Credentials")).toBe(false);
    }
    const call = await api.request("/rpc/thread/list", {
      method: "POST",
      as: "tanaka",
      headers: { Origin: "http://localhost:4320", "Content-Type": "application/json" },
      body: rpcBody({ status: "open" }),
    });
    expect(call.status).toBe(200);
    expect(call.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:4320");
  });

  test("当てはまらないオリジンには許さず、WARN を出す", async () => {
    const api = start();
    for (const origin of [
      "https://evil.example",
      "http://staging.example.com",
      "https://a.pr-7-myteam.vercel.app",
      "null",
    ]) {
      const pre = await api.request("/rpc/thread/list", preflight(origin));
      expect(pre.headers.has("Access-Control-Allow-Origin")).toBe(false);
      expect(pre.headers.has("Access-Control-Allow-Methods")).toBe(false);
    }
    const call = await api.request("/rpc/thread/list", {
      method: "POST",
      as: "tanaka",
      headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      body: rpcBody({ status: "open" }),
    });
    expect(call.headers.has("Access-Control-Allow-Origin")).toBe(false);
    expect(api.lines).toContainEqual(
      expect.objectContaining({ level: "warn", event: "cors.rejected", origin: "https://evil.example" }),
    );
  });

  test("/screenshots もサイトの URL だけ。サーバー自身、拡張機能、ほかのパスには CORS の見出しを付けない", async () => {
    const api = start();
    const shot = await api.request("/screenshots/x.webp", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:4320", "Access-Control-Request-Method": "GET" },
    });
    expect(shot.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:4320");
    expect(shot.headers.get("Access-Control-Allow-Methods")).toBe("GET");

    for (const [path, origin] of [
      ["/rpc/thread/list", "http://localhost:4310"],
      ["/rpc/thread/list", "chrome-extension://abcdefghijklmnopabcdefghijklmnop"],
      ["/api/auth/sign-in/email", "http://localhost:4320"],
      ["/healthz", "http://localhost:4320"],
    ] as const) {
      const res = await api.request(path, { method: "POST", headers: { Origin: origin } });
      expect([path, origin, res.headers.has("Access-Control-Allow-Origin")]).toEqual([path, origin, false]);
    }
    expect(api.lines.filter((l) => l.event === "cors.rejected")).toEqual([]);
  });
});

describe("GET /screenshots/<threadId>.webp（ADR-011）", () => {
  test("image/webp と nosniff を付けて返す", async () => {
    const api = start();
    const threadId = api.threadOn(...demo.pricingButton);
    const image = webp(48);
    await api.client("kato").thread.uploadScreenshot({ threadId, image });
    const res = await api.request(`/screenshots/${threadId}.webp`, { as: "tanaka" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/webp");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBe("private, no-cache");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(await image.arrayBuffer()));
    expect(api.lines.at(-1)).toMatchObject({
      event: "request",
      procedure: `/screenshots/${threadId}.webp`,
      status: 200,
    });
  });

  test("ないスレッド、スクリーンショットのないスレッド、形の違う名前は 404", async () => {
    const api = start();
    const noShot = api.threadOn(...demo.pricingTable);
    for (const name of [
      `${Bun.randomUUIDv7()}.webp`,
      `${noShot}.webp`,
      `${noShot.toUpperCase()}.webp`,
      "..%2Fwild-thread.sqlite",
    ]) {
      expect([name, (await api.request(`/screenshots/${name}`, { as: "kato" })).status]).toEqual([name, 404]);
    }
  });
});
