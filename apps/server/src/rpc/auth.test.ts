// auth.* and Better Auth on the shared mode (02-01, sections 5 and 7; ADR-005, ADR-020).
import { describe, expect, test } from "bun:test";
import { and, eq, isNull } from "drizzle-orm";
import {
  type ApiClient,
  cookieHeaderOf,
  demo,
  demoPassword,
  plainErrorOf,
  reasonOf,
  rejection,
  rpcErrorOf,
  testAdminHtml,
  useApiTestResources,
  webp,
} from "../api-test-support";
import { consumeLoginCode, loginCodeTtlMs } from "../auth/login-codes";
import { demoUsers } from "../db/demo-data";
import * as t from "../db/schema";
import { testExtensionId } from "../test-support";

const { start } = useApiTestResources();

type Api = ReturnType<typeof start>;

/** What a browser sends from the admin's own pages. */
const fromAdmin = { Origin: "http://localhost:4310" };

const owner = { projectName: "サイトリニューアル", name: "加藤", email: "kato@example.com", password: "long-enough" };

const inviteOf = (api: Api, role: "member" | "guest") => {
  const row = api.db
    .select({ token: t.inviteLink.token })
    .from(t.inviteLink)
    .where(and(eq(t.inviteLink.role, role), isNull(t.inviteLink.revokedAt)))
    .get();
  if (!row) throw new Error(`no ${role} invite`);
  return row.token;
};

/** The code in a redirectTo's hash. */
const codeOf = (redirectTo: string) => new URLSearchParams(new URL(redirectTo).hash.slice(1)).get("wild-thread-code");

const signInRequest = (email: string, password: string) =>
  new Request("http://localhost:4310/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:4310" },
    body: JSON.stringify({ email, password }),
  });

describe("はじめる → ログイン → cookie で /rpc", () => {
  test("アカウントがなければはじめられ、オーナーになり、cookie のセッションが返る", async () => {
    const api = start({ seeded: false });
    expect(await api.client(null).site.check()).toMatchObject({ needsSetup: true, projectName: null });

    const res = await api.request("/rpc/auth/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:4310" },
      body: JSON.stringify({ json: { ...owner, email: "  Kato@Example.com " } }),
    });
    expect(res.status).toBe(200);
    const { json } = (await res.json()) as { json: { user: { role: string; email: string } } };
    expect(json.user).toMatchObject({ role: "owner", email: "kato@example.com", name: "加藤" });
    const cookie = cookieHeaderOf(res);
    expect(cookie).toContain("wild-thread.session_token=");
    const setCookie = res.headers.getSetCookie().join("\n");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");

    const admin = api.client(null, { Cookie: cookie, Origin: "http://localhost:4310" });
    expect((await admin.auth.me()).user).toMatchObject({ name: "加藤", role: "owner" });
    expect(await api.client(null).site.check()).toMatchObject({ needsSetup: false, projectName: "サイトリニューアル" });
    expect(api.db.select().from(t.project).get()).toMatchObject({ mode: "shared", name: "サイトリニューアル" });

    // Signing in again through Better Auth gives another working session.
    const again = await api.app.handle(signInRequest("kato@example.com", "long-enough"));
    expect(again.status).toBe(200);
    const list = await api
      .client(null, { Cookie: cookieHeaderOf(again), Origin: "http://localhost:4310" })
      .thread.list({
        status: "all",
      });
    expect(list.threads).toEqual([]);
  });

  test("アカウントがあれば ALREADY_SET_UP", async () => {
    const api = start();
    expect(await reasonOf(api.client(null, fromAdmin).auth.setup(owner))).toBe("ALREADY_SET_UP");
  });

  test("入力の誤りは VALIDATION（短いパスワード、メールアドレスの形、空の名前）", async () => {
    const api = start({ seeded: false });
    for (const input of [
      { ...owner, password: "short" },
      { ...owner, email: "not-an-address" },
      { ...owner, name: "  " },
      { ...owner, projectName: "" },
    ]) {
      expect(await reasonOf(api.client(null, fromAdmin).auth.setup(input))).toBe("VALIDATION");
    }
  });

  test("ログインは Better Auth の形でエラーを返す。違うパスワードは INVALID_EMAIL_OR_PASSWORD", async () => {
    const api = start();
    const res = await api.app.handle(signInRequest("kato@example.com", "wrong-password"));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
    const ok = await api.app.handle(signInRequest("kato@example.com", demoPassword));
    expect(ok.status).toBe(200);
  });

  test("Better Auth の口は、ログインとログアウトのほかはつながない（公開のサインアップ、名前の変更など）", async () => {
    const api = start();
    const cookie = await api.signIn("tanaka@client.example.jp", demoPassword);
    const rename = await api.request("/api/auth/update-user", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:4310", Cookie: cookie },
      body: JSON.stringify({ name: "x".repeat(100) }),
    });
    expect(rename.status).toBe(404);
    expect(
      api.db
        .select({ name: t.user.name })
        .from(t.user)
        .where(eq(t.user.id, api.idOf("tanaka")))
        .get(),
    ).toEqual({
      name: "田中",
    });
    const session = await api.request("/api/auth/get-session", { headers: { Cookie: cookie } });
    expect(session.status).toBe(404);
    expect(api.lines.at(-1)).toMatchObject({ event: "request", procedure: "/api/auth/get-session", status: 404 });
    for (const path of [
      "/api/auth/sign-up/email",
      "/api/auth/sign-up",
      "/api/auth//sign-up/email",
      "/api/auth/sign-in/email/",
    ]) {
      const res = await api.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:4310" },
        body: JSON.stringify({ name: "x", email: "x@example.com", password: "long-enough" }),
      });
      expect([path, res.status]).toEqual([path, 404]);
    }
    expect(api.db.select().from(t.user).where(eq(t.user.email, "x@example.com")).get()).toBeUndefined();
  });

  test("ログインは IP ごとに1分10回まで", async () => {
    const api = start();
    for (let i = 0; i < 10; i += 1) {
      expect((await api.app.handle(signInRequest("kato@example.com", "wrong-password"))).status).toBe(401);
    }
    const limited = await api.app.handle(signInRequest("kato@example.com", demoPassword));
    expect(limited.status).toBe(429);
    expect(api.lines.at(-1)).toMatchObject({
      level: "warn",
      event: "request",
      procedure: "/api/auth/sign-in/email",
      status: 429,
      reason: "RATE_LIMITED",
    });
    const retryAfter = Number(limited.headers.get("X-Retry-After"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  test("ログインとログアウトは、サーバー自身の Origin からだけ受け付ける", async () => {
    const api = start();
    const cookie = await api.signIn("kato@example.com", demoPassword);
    for (const headers of [{ Origin: "https://evil.example" }, {}] as Record<string, string>[]) {
      const out = await api.request("/api/auth/sign-out", { method: "POST", headers: { ...headers, Cookie: cookie } });
      expect(out.status).toBe(403);
      expect((await plainErrorOf(out)).data.reason).toBe("ORIGIN_NOT_ALLOWED");
      const signIn = await api.request("/api/auth/sign-in/email", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "kato@example.com", password: demoPassword }),
      });
      expect(signIn.status).toBe(403);
      expect(signIn.headers.getSetCookie()).toEqual([]);
    }
    const admin = api.client(null, { Cookie: cookie, Origin: "http://localhost:4310" });
    expect((await admin.auth.me()).user.name).toBe("加藤");
  });

  test("Better Auth の中の想定外のエラーは、API のエラーの形で返し、ERROR のログに出す", async () => {
    const api = start();
    api.db.$client.exec("ALTER TABLE session RENAME TO session_gone");
    const res = await api.app.handle(signInRequest("kato@example.com", demoPassword));
    expect(res.status).toBe(500);
    expect((await plainErrorOf(res)).data.reason).toBe("UNEXPECTED");
    expect(api.lines.at(-1)).toMatchObject({
      level: "error",
      event: "request",
      procedure: "/api/auth/sign-in/email",
      reason: "UNEXPECTED",
    });
  });

  test("ログアウトすると、その cookie では呼べない", async () => {
    const api = start();
    const cookie = await api.signIn("kato@example.com", demoPassword);
    const headers = { Cookie: cookie, Origin: "http://localhost:4310" };
    const out = await api.request("/api/auth/sign-out", { method: "POST", headers });
    expect(out.status).toBe(200);
    expect(await reasonOf(api.client(null, headers).auth.me())).toBe("NOT_SIGNED_IN");
  });
});

describe("cookie の要求の Origin（02-01 の7章）", () => {
  test("cookie のセッションは、Origin がサーバー自身のときだけ通す", async () => {
    const api = start();
    const cookie = await api.signIn("sato@example.com", demoPassword);
    expect((await api.client(null, { Cookie: cookie, Origin: "http://localhost:4310" }).auth.me()).user.name).toBe(
      "佐藤",
    );
    // Any port of localhost is the same site, so a page there may send the admin's cookie along.
    const refused: Record<string, string>[] = [{ Cookie: cookie, Origin: "http://localhost:4320" }, { Cookie: cookie }];
    for (const headers of refused) {
      const error = await rejection(api.client(null, headers).auth.me());
      expect(error).toMatchObject({ status: 403, data: { reason: "ORIGIN_NOT_ALLOWED" } });
    }
  });

  test("スクリーンショットの GET は Origin なしでも cookie で通す（管理画面の <img>）", async () => {
    const api = start();
    const cookie = await api.signIn("kato@example.com", demoPassword);
    const threadId = api.threadOn(...demo.pricingButton);
    await api.client("kato").thread.uploadScreenshot({ threadId, image: webp() });
    const res = await api.request(`/screenshots/${threadId}.webp`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
  });

  test("bearer で認証した要求は cookie を見ない", async () => {
    const api = start();
    const katoCookie = await api.signIn("kato@example.com", demoPassword);
    const tanaka = api.client("tanaka", { Cookie: katoCookie, Origin: "http://localhost:4310" });
    expect((await tanaka.auth.me()).user.name).toBe("田中");
    const broken = api.client(null, {
      Authorization: "Bearer not-a-token",
      Cookie: katoCookie,
      Origin: "http://localhost:4310",
    });
    expect(await reasonOf(broken.auth.me())).toBe("NOT_SIGNED_IN");
  });
});

describe("招待から参加する", () => {
  test("lookupInvite はプロジェクト名とロールを返し、join でそのロールのアカウントができて cookie が返る", async () => {
    const api = start();
    const token = inviteOf(api, "guest");
    expect(await api.client(null).auth.lookupInvite({ token })).toEqual({
      projectName: "サイトリニューアル",
      role: "guest",
    });
    const res = await api.request("/rpc/auth/join", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:4310" },
      body: JSON.stringify({ json: { token, name: " 鈴木 ", email: "suzuki@example.com", password: "long-enough" } }),
    });
    expect(res.status).toBe(200);
    const admin = api.client(null, { Cookie: cookieHeaderOf(res), Origin: "http://localhost:4310" });
    expect((await admin.auth.me()).user).toMatchObject({ name: "鈴木", email: "suzuki@example.com", role: "guest" });
    expect(await reasonOf(admin.thread.resolve({ threadId: api.threadOn(...demo.pricingButton) }))).toBe(
      "ROLE_REQUIRED",
    );
  });

  test("参加とはじめるは、サーバー自身の Origin からだけ受け付ける（ほかのサイトのフォームからログインさせない）", async () => {
    const api = start();
    const token = inviteOf(api, "guest");
    const input = { token, name: "偽物", email: "sock@evil.example", password: "attacker-pw" };
    for (const headers of [{ Origin: "https://evil.example" }, {}] as Record<string, string>[]) {
      const form = new FormData();
      form.set("data", JSON.stringify({ json: input }));
      const res = await api.request("/rpc/auth/join", { method: "POST", headers, body: form });
      expect(res.status).toBe(403);
      expect((await rpcErrorOf(res)).data.reason).toBe("ORIGIN_NOT_ALLOWED");
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    expect(api.db.select().from(t.user).where(eq(t.user.email, "sock@evil.example")).get()).toBeUndefined();
    const empty = start({ seeded: false });
    expect(await reasonOf(empty.client(null, { Origin: "http://localhost:4320" }).auth.setup(owner))).toBe(
      "ORIGIN_NOT_ALLOWED",
    );
    expect(await empty.client(null).site.check()).toMatchObject({ needsSetup: true });
  });

  test("再発行した古いリンクと知らないリンクは INVITE_REVOKED", async () => {
    const api = start();
    const old = inviteOf(api, "member");
    await api.client("kato").project.reissueInvite({ role: "member" });
    const client = api.client(null, fromAdmin);
    expect(await reasonOf(client.auth.lookupInvite({ token: old }))).toBe("INVITE_REVOKED");
    expect(await reasonOf(client.auth.lookupInvite({ token: "unknown" }))).toBe("INVITE_REVOKED");
    const join = { token: old, name: "鈴木", email: "suzuki@example.com", password: "long-enough" };
    expect(await reasonOf(client.auth.join(join))).toBe("INVITE_REVOKED");
    expect(await client.auth.join({ ...join, token: inviteOf(api, "member") })).toMatchObject({
      user: { role: "member" },
    });
  });

  test("使われているメールアドレス（削除した人を含む、大文字小文字を問わない）は EMAIL_TAKEN", async () => {
    const api = start();
    await api.client("kato").project.removeMember({ userId: api.idOf("tanaka") });
    const token = inviteOf(api, "member");
    for (const email of ["SATO@example.com", demoUsers.tanaka.email]) {
      const call = api.client(null, fromAdmin).auth.join({ token, name: "誰か", email, password: "long-enough" });
      expect([email, await reasonOf(call)]).toEqual([email, "EMAIL_TAKEN"]);
    }
  });

  test("join、setup、exchangeCode、lookupInvite は、手続きごとに IP ごとに1分10回まで", async () => {
    let at = new Date("2026-12-10T01:00:00Z");
    const api = start({ now: () => at });
    const client = api.client(null, fromAdmin);
    for (let i = 0; i < 10; i += 1) {
      expect(await reasonOf(client.auth.lookupInvite({ token: "unknown" }))).toBe("INVITE_REVOKED");
      expect(await reasonOf(client.auth.exchangeCode({ code: "unknown" }))).toBe("CODE_EXPIRED");
    }
    expect(await reasonOf(client.auth.lookupInvite({ token: "unknown" }))).toBe("RATE_LIMITED");
    expect(await reasonOf(client.auth.exchangeCode({ code: "unknown" }))).toBe("RATE_LIMITED");
    expect(api.lines.at(-1)).toMatchObject({ level: "warn", reason: "RATE_LIMITED" });
    // join and setup count on their own.
    expect(await reasonOf(client.auth.setup(owner))).toBe("ALREADY_SET_UP");
    at = new Date(at.getTime() + 60_001);
    expect(await reasonOf(client.auth.lookupInvite({ token: "unknown" }))).toBe("INVITE_REVOKED");
  });
});

/** A client calling from the fictional site, where the codes in these tests are handed (the browser sends Origin). */
const fromPage = (api: { client: (person: null, headers: Record<string, string>) => ApiClient }) =>
  api.client(null, { Origin: "http://localhost:4320" });

describe("ログインのコード（ADR-005、ADR-020）", () => {
  test("サイトの URL に当てはまる戻り先にコードを付けて返し、引き換えると bearer で呼べる", async () => {
    const api = start();
    const kato = await api.cookieClient("kato");
    const { redirectTo } = await kato.auth.createLoginCode({ returnTo: "http://localhost:4320/pricing?x=1" });
    expect(redirectTo).toMatch(/^http:\/\/localhost:4320\/pricing\?x=1#wild-thread-code=[A-Za-z0-9_-]{43}$/);
    const code = codeOf(redirectTo) ?? "";
    // Only the hash is stored.
    expect(api.db.select().from(t.loginCode).all()).toEqual([
      expect.objectContaining({ returnOrigin: "http://localhost:4320", usedAt: null }),
    ]);
    expect(JSON.stringify(api.db.select().from(t.loginCode).all())).not.toContain(code);

    const exchanged = await fromPage(api).auth.exchangeCode({ code });
    expect(exchanged.user).toMatchObject({ name: "加藤", role: "owner", email: "kato@example.com" });
    const days = (Date.parse(exchanged.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
    const page = api.client(null, { Authorization: `Bearer ${exchanged.token}` });
    expect((await page.thread.list({ status: "open" })).counts.open).toBe(4);
    expect((await page.auth.me()).user.name).toBe("加藤");
  });

  test("スレッドを開いていたハッシュには & でつなぐ。* で当てはまる戻り先と、許した拡張機能にも渡す", async () => {
    const api = start();
    const sato = await api.cookieClient("sato");
    const thread = "0193a8c2-0000-7000-8000-000000000000";
    const withThread = await sato.auth.createLoginCode({
      returnTo: `https://staging.example.com/a#wild-thread=${thread}`,
    });
    expect(withThread.redirectTo).toMatch(
      new RegExp(`^https://staging.example.com/a#wild-thread=${thread}&wild-thread-code=[A-Za-z0-9_-]{43}$`),
    );
    const wildcard = await sato.auth.createLoginCode({ returnTo: "https://pr-12-myteam.vercel.app/", confirmed: true });
    expect(codeOf(wildcard.redirectTo)).toHaveLength(43);
    const extension = await sato.auth.createLoginCode({ returnTo: `https://${testExtensionId}.chromiumapp.org/` });
    expect(extension.redirectTo).toStartWith(`https://${testExtensionId}.chromiumapp.org/#wild-thread-code=`);
  });

  test("サイトの URL に当てはまらない戻り先、許していない拡張機能は ORIGIN_NOT_ALLOWED", async () => {
    const api = start();
    const kato = await api.cookieClient("kato");
    for (const returnTo of [
      "https://evil.example/",
      "http://staging.example.com/",
      "https://a.pr-12-myteam.vercel.app/",
      "http://localhost:4310/comments",
      "https://ponmlkjihgfedcbaponmlkjihgfedcba.chromiumapp.org/",
      `http://${testExtensionId}.chromiumapp.org/`,
      "https://user:pw@staging.example.com/",
    ]) {
      const error = await rejection(kato.auth.createLoginCode({ returnTo }));
      expect([returnTo, error.data.reason]).toEqual([returnTo, "ORIGIN_NOT_ALLOWED"]);
    }
    expect(await reasonOf(kato.auth.createLoginCode({ returnTo: "javascript:alert(1)" }))).toBe("VALIDATION");
    expect(api.db.select().from(t.loginCode).all()).toEqual([]);
    expect(api.lines).toContainEqual(
      expect.objectContaining({ level: "warn", procedure: "auth.createLoginCode", reason: "ORIGIN_NOT_ALLOWED" }),
    );
  });

  test("* だけで当てはまる戻り先は、確かめた印（confirmed）がなければ渡さない", async () => {
    const api = start();
    const kato = await api.cookieClient("kato");
    const error = await rejection(kato.auth.createLoginCode({ returnTo: "https://pr-12-myteam.vercel.app/" }));
    expect(error.data.reason).toBe("ORIGIN_NOT_ALLOWED");
    expect(api.db.select().from(t.loginCode).all()).toEqual([]);
    // Without "*", no confirmation is needed (the page goes back at once).
    expect(await kato.auth.createLoginCode({ returnTo: "http://localhost:4320/" })).toHaveProperty("redirectTo");
  });

  test("渡したページのオリジンからだけ引き換えられる。ほかから試しても、コードはそのページで使える", async () => {
    const api = start();
    const kato = await api.cookieClient("kato");
    const code = codeOf((await kato.auth.createLoginCode({ returnTo: "http://localhost:4320/" })).redirectTo) ?? "";
    const others: Record<string, string>[] = [
      { Origin: "https://evil.example" },
      { Origin: "http://localhost:5173" },
      {},
    ];
    for (const headers of others) {
      expect(await reasonOf(api.client(null, headers).auth.exchangeCode({ code }))).toBe("CODE_EXPIRED");
    }
    expect((await fromPage(api).auth.exchangeCode({ code })).user.name).toBe("加藤");
  });

  test("拡張機能へのコードは、その拡張機能（chrome-extension://<ID>）から引き換える", async () => {
    const api = start();
    const kato = await api.cookieClient("kato");
    const { redirectTo } = await kato.auth.createLoginCode({ returnTo: `https://${testExtensionId}.chromiumapp.org/` });
    const code = codeOf(redirectTo) ?? "";
    expect(await reasonOf(fromPage(api).auth.exchangeCode({ code }))).toBe("CODE_EXPIRED");
    const extension = api.client(null, { Origin: `chrome-extension://${testExtensionId}` });
    expect((await extension.auth.exchangeCode({ code })).user.name).toBe("加藤");
  });

  test("コードは1回だけ、60秒で切れる。どちらも CODE_EXPIRED", async () => {
    let at = new Date("2026-12-10T01:00:00Z");
    const api = start({ now: () => at });
    const kato = await api.cookieClient("kato");
    const first = codeOf((await kato.auth.createLoginCode({ returnTo: "http://localhost:4320/" })).redirectTo) ?? "";
    await fromPage(api).auth.exchangeCode({ code: first });
    const reused = await rejection(fromPage(api).auth.exchangeCode({ code: first }));
    expect(reused).toMatchObject({ status: 401, data: { reason: "CODE_EXPIRED" } });
    expect(api.lines.at(-1)).toMatchObject({ level: "warn", reason: "CODE_EXPIRED" });

    const late = codeOf((await kato.auth.createLoginCode({ returnTo: "http://localhost:4320/" })).redirectTo) ?? "";
    at = new Date(at.getTime() + loginCodeTtlMs);
    expect(await reasonOf(fromPage(api).auth.exchangeCode({ code: late }))).toBe("CODE_EXPIRED");
  });

  test("同じコードを同時に引き換えても、通るのは1回", async () => {
    const api = start();
    const kato = await api.cookieClient("kato");
    const code = codeOf((await kato.auth.createLoginCode({ returnTo: "http://localhost:4320/" })).redirectTo) ?? "";
    const results = await Promise.allSettled([1, 2, 3].map(() => fromPage(api).auth.exchangeCode({ code })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(consumeLoginCode(api.db, code, new Date(), "http://localhost:4320")).toBeNull();
  });
});

describe("削除したユーザー（02-01 の7章）", () => {
  test("ログインは ACCOUNT_REMOVED。セッション、トークン、使っていないコードは無効になる", async () => {
    const api = start();
    const tanakaCookie = await api.signIn("tanaka@client.example.jp", demoPassword);
    const kato = await api.cookieClient("kato");
    // A code issued for tanaka before the removal.
    const tanakaAdmin = api.client(null, { Cookie: tanakaCookie, Origin: "http://localhost:4310" });
    const pending = codeOf((await tanakaAdmin.auth.createLoginCode({ returnTo: "http://localhost:4320/" })).redirectTo);

    await kato.project.removeMember({ userId: api.idOf("tanaka") });

    const signIn = await api.app.handle(signInRequest("tanaka@client.example.jp", demoPassword));
    expect(signIn.status).toBe(401);
    expect(await signIn.json()).toMatchObject({ code: "ACCOUNT_REMOVED" });
    expect(api.lines.at(-1)).toMatchObject({ event: "request", status: 401, reason: "ACCOUNT_REMOVED" });
    expect(await reasonOf(tanakaAdmin.auth.me())).toBe("NOT_SIGNED_IN");
    expect(await reasonOf(api.client("tanaka").thread.list({ status: "all" }))).toBe("NOT_SIGNED_IN");
    expect(await reasonOf(fromPage(api).auth.exchangeCode({ code: pending ?? "" }))).toBe("CODE_EXPIRED");
  });

  test("削除と行き違いで残ったセッションでも、削除した人は ACCOUNT_REMOVED", async () => {
    const api = start();
    const removedAt = new Date();
    api.db
      .update(t.user)
      .set({ removedAt })
      .where(eq(t.user.id, api.idOf("sato")))
      .run();
    expect(await reasonOf(api.client("sato").auth.me())).toBe("ACCOUNT_REMOVED");
  });
});

describe("ログに秘密を出さない", () => {
  test("セッションを読めないときのエラーのログに、トークンを出さない", async () => {
    const api = start();
    const kato = await api.cookieClient("kato");
    const code = codeOf((await kato.auth.createLoginCode({ returnTo: "http://localhost:4320/" })).redirectTo) ?? "";
    const { token } = await fromPage(api).auth.exchangeCode({ code });
    api.db.$client.exec("ALTER TABLE session RENAME TO session_gone");
    const page = api.client(null, { Authorization: `Bearer ${token}` });
    expect(await reasonOf(page.thread.list({ status: "all" }))).toBe("UNEXPECTED");
    const errors = api.lines.filter((line) => line.level === "error");
    expect(errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(api.lines)).not.toContain(token);
  });
});

describe("/api/auth と管理画面の入口", () => {
  test("/api/auth にはほかのオリジンへの CORS を付けない", async () => {
    const api = start();
    const res = await api.request("/api/auth/sign-in/email", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:4320", "Access-Control-Request-Method": "POST" },
    });
    expect(res.headers.has("Access-Control-Allow-Origin")).toBe(false);
  });

  test("送り元の IP を名乗る見出しは受け取らず、サーバーが決めたものに置き換える", async () => {
    const api = start();
    for (let i = 0; i < 10; i += 1) {
      const request = signInRequest("kato@example.com", "wrong-password");
      request.headers.set("x-wild-thread-client-ip", `198.51.100.${i}`);
      await api.app.handle(request);
    }
    const spoofed = signInRequest("kato@example.com", demoPassword);
    spoofed.headers.set("x-wild-thread-client-ip", "198.51.100.200");
    expect((await api.app.handle(spoofed)).status).toBe(429);
  });

  test("管理画面の HTML は、ほかのサイトの iframe の中で開けない", async () => {
    const api = start();
    for (const path of ["/", "/login", "/setup", "/comments", "/settings", "/invite/abc"]) {
      const res = await api.request(path);
      expect([path, res.status]).toEqual([path, 200]);
      expect(res.headers.get("Content-Security-Policy")).toBe("frame-ancestors 'none'");
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
      expect(await res.text()).toBe(testAdminHtml);
    }
    const asset = await api.request("/assets/index-abc123.js");
    expect(asset.status).toBe(200);
    for (const path of ["/assets/../index.html", "/assets/%2e%2e/index.html", "/assets/", "/assets/missing.js"]) {
      expect([path, (await api.request(path)).status]).toEqual([path, 404]);
    }
  });

  test("auth.me は、資格情報がなければ NOT_SIGNED_IN", async () => {
    const api = start();
    const res = await api.request("/rpc/auth/me", { method: "POST", headers: { "Content-Type": "application/json" } });
    expect(res.status).toBe(401);
    expect((await rpcErrorOf(res)).data.reason).toBe("NOT_SIGNED_IN");
  });
});
