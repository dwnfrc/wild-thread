import { describe, expect, test, vi } from "vitest";
import {
  type BackgroundDeps,
  createBackground,
  type From,
  fromOf,
  refreshAfter,
  refreshEmptyAfter,
} from "./background-core";
import { fromBase64, toBase64 } from "./messages";

const server = "http://localhost:4310";
const site = "http://localhost:4320";
const checkAnswer = {
  server: "wild-thread",
  version: "0.1.0",
  mode: "shared",
  projectName: "サイトリニューアル",
  needsSetup: false,
  siteUrls: [site, "https://*-myteam.vercel.app"],
};
const popup: From = { extension: true };
const tab = (origin: string, tabId = 3): From => ({ page: { origin, tabId, windowId: 7 } });

/** oRPC's answer for a procedure (its RPC protocol: the value under `json`). */
const rpc = (json: unknown, status = 200) =>
  new Response(JSON.stringify({ json }), { status, headers: { "content-type": "application/json" } });
const rpcError = (status: number, code: string, reason: string) =>
  rpc({ defined: true, code, status, message: reason, data: { reason, requestId: "r" } }, status);

function fake(answers: Record<string, () => Response | Promise<Response>> = {}) {
  const stored = new Map<string, unknown>();
  let now = 1_000_000;
  const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const answer = answers[url.pathname];
    if (!answer) throw new TypeError("Failed to fetch");
    return answer();
  });
  const deps: BackgroundDeps = {
    storage: {
      get: async (key) => stored.get(key),
      set: async (key, value) => void stored.set(key, value),
      remove: async (key) => void stored.delete(key),
    },
    fetch: fetch as unknown as typeof globalThis.fetch,
    now: () => now,
    launchWebAuthFlow: vi.fn(
      async () => "https://ebdmeajbnfgkeclbobifipolnaficofo.chromiumapp.org/#wild-thread-code=c0de",
    ),
    redirectUrl: () => "https://ebdmeajbnfgkeclbobifipolnaficofo.chromiumapp.org/",
    activeTabId: vi.fn(async () => 3),
    capture: vi.fn(async () => "data:image/png;base64,AAAA"),
  };
  return {
    background: createBackground(deps),
    stored,
    fetch,
    deps,
    later: (ms: number) => {
      now += ms;
    },
    /** As after a connect: the server saved and its answer remembered. */
    connected: (mode: "shared" | "local" = "shared") => {
      stored.set("server", server);
      stored.set(`site:${server}`, { checkedAt: now, site: { mode, siteUrls: checkAnswer.siteUrls } });
    },
  };
}

const paths = (fetch: ReturnType<typeof fake>["fetch"]) =>
  fetch.mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : String(input)).pathname);

describe("サーバーへの接続（design-spec 6.9）", () => {
  test("保存していなければ none、保存するとオリジンにして覚え、site.check の答えを返して覚える", async () => {
    const { background, stored } = fake({ "/rpc/site/check": () => rpc(checkAnswer) });
    expect(await background.handle({ kind: "check" }, popup)).toEqual({ state: "none" });
    const connection = await background.handle({ kind: "connect", server: " http://localhost:4310/some/path " }, popup);
    expect(stored.get("server")).toBe(server);
    expect(connection).toEqual({
      state: "connected",
      server,
      mode: "shared",
      siteUrls: checkAnswer.siteUrls,
      projectName: "サイトリニューアル",
      needsSetup: false,
    });
    expect(stored.get(`site:${server}`)).toEqual({
      checkedAt: 1_000_000,
      site: { mode: "shared", siteUrls: checkAnswer.siteUrls },
    });
  });

  test("http(s) の URL でなければ保存しない", async () => {
    const { background, stored } = fake();
    await expect(background.handle({ kind: "connect", server: "review.example.com" }, popup)).rejects.toThrow();
    expect(stored.has("server")).toBe(false);
  });

  test("断られても、前に覚えた一覧は消さない", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { background, stored, connected } = fake({
      "/rpc/site/check": () => rpcError(403, "FORBIDDEN", "LOCAL_ONLY"),
    });
    connected();
    await background.handle({ kind: "check" }, popup);
    expect(stored.get(`site:${server}`)).toEqual({
      checkedAt: 1_000_000,
      site: { mode: "shared", siteUrls: checkAnswer.siteUrls },
    });
  });

  test("はじめる前のサーバーは、前に覚えた答えも消し、描くサーバーとして覚えない", async () => {
    const { background, stored, connected } = fake({
      "/rpc/site/check": () => rpc({ ...checkAnswer, projectName: null, needsSetup: true }),
    });
    connected();
    const connection = await background.handle({ kind: "check" }, popup);
    expect(connection).toMatchObject({ state: "connected", needsSetup: true, projectName: null });
    expect(stored.get(`site:${server}`)).toEqual({ checkedAt: 1_000_000, site: null });
  });

  test("つながらなければ、前に覚えた答えを添えて offline", async () => {
    const { background, connected } = fake();
    connected();
    expect(await background.handle({ kind: "check" }, popup)).toEqual({
      state: "offline",
      server,
      remembered: { mode: "shared", siteUrls: checkAnswer.siteUrls },
    });
  });

  test("ローカルのサーバーに断られたら refused（LOCAL_ONLY）", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { background, stored } = fake({ "/rpc/site/check": () => rpcError(403, "FORBIDDEN", "LOCAL_ONLY") });
    stored.set("server", server);
    expect(await background.handle({ kind: "check" }, popup)).toEqual({ state: "refused", server, localOnly: true });
  });
});

describe("ページを開いたとき（02-01 の2章、3）", () => {
  test("覚えた一覧に当てはまらないページは、サーバーに聞かない。1時間たつと聞き直す", async () => {
    const { background, fetch, connected, later } = fake({ "/rpc/site/check": () => rpc(checkAnswer) });
    connected();
    expect(await background.handle({ kind: "visit" }, tab("https://news.example.com"))).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    later(refreshAfter);
    expect(await background.handle({ kind: "visit" }, tab("https://news.example.com"))).toBeNull();
    expect(paths(fetch)).toEqual(["/rpc/site/check"]);
  });

  test("はじめる前のサーバーは、1分たてば、どのページからでも聞き直す", async () => {
    let answer: Record<string, unknown> = { ...checkAnswer, projectName: null, needsSetup: true };
    const { background, fetch, stored, later } = fake({ "/rpc/site/check": () => rpc(answer) });
    stored.set("server", server);
    expect(await background.handle({ kind: "visit" }, tab(site))).toBeNull();
    expect(await background.handle({ kind: "visit" }, tab(site))).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    answer = checkAnswer;
    later(refreshEmptyAfter);
    expect(await background.handle({ kind: "visit" }, tab(site))).toEqual({ server, mode: "shared", reachable: true });
  });

  test("リダイレクトに従わず、cookie を送らない（site.check も）", async () => {
    const { background, fetch, stored } = fake({ "/rpc/site/check": () => rpc(checkAnswer) });
    stored.set("server", server);
    await background.handle({ kind: "check" }, popup);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit", redirect: "error" });
  });

  test("当てはまるページは聞き直して描く。つながらなければ覚えた答えで、つながらない表示で描く", async () => {
    const { background, fetch, connected } = fake({ "/rpc/site/check": () => rpc(checkAnswer) });
    connected();
    expect(await background.handle({ kind: "visit" }, tab(site))).toEqual({ server, mode: "shared", reachable: true });
    expect(paths(fetch)).toEqual(["/rpc/site/check"]);
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await background.handle({ kind: "visit" }, tab(site))).toEqual({ server, mode: "shared", reachable: false });
  });

  test("* だけで当てはまるページとサーバー自身のページには描かない。ローカルはその PC のページに描く", async () => {
    const { background, connected } = fake({ "/rpc/site/check": () => rpc(checkAnswer) });
    connected();
    for (const origin of ["https://evil-myteam.vercel.app", server])
      expect(await background.handle({ kind: "visit" }, tab(origin))).toBeNull();
    const local = fake({ "/rpc/site/check": () => rpc({ ...checkAnswer, mode: "local", siteUrls: [] }) });
    local.connected("local");
    expect(await local.background.handle({ kind: "visit" }, tab("http://localhost:5173"))).toEqual({
      server,
      mode: "local",
      reachable: true,
    });
    expect(await local.background.handle({ kind: "visit" }, tab("http://127.0.0.1:4310"))).toBeNull();
  });
});

describe("頼める相手", () => {
  // The senders as Chrome gives them (Chrome 160).
  const own = { id: "ebdmeajbnfgkeclbobifipolnaficofo", pages: "chrome-extension://ebdmeajbnfgkeclbobifipolnaficofo/" };
  const page = { id: own.id, url: `${site}/pricing`, origin: site };

  test("タブのページ、拡張機能のページ、まだタブに入っていないページを見分け、ほかには答えない", () => {
    expect(fromOf({ ...page, frameId: 0, tab: { id: 3, windowId: 7 } }, own)).toEqual(tab(site));
    expect(fromOf({ id: own.id, url: `${own.pages}popup.html`, origin: own.pages.slice(0, -1) }, own)).toEqual(popup);
    expect(fromOf(page, own)).toEqual({ page: null });
    expect(fromOf({ ...page, frameId: 5, tab: { id: 3, windowId: 7 } }, own)).toBeNull();
    expect(fromOf({ ...page, id: "another-extension", frameId: 0, tab: { id: 3, windowId: 7 } }, own)).toBeNull();
  });

  test("まだタブに入っていないページ（ログイン画面の最初のページ）には、描かないと答え、ほかは受けない", async () => {
    const { background, fetch, connected } = fake({ "/rpc/site/check": () => rpc(checkAnswer) });
    connected();
    expect(await background.handle({ kind: "visit" }, { page: null })).toBeNull();
    await expect(background.handle({ kind: "signedIn" }, { page: null })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  test("描かないページ（* だけで当てはまるページを含む）からは、中継もログインも撮影も受けない", async () => {
    const { background, fetch, deps, connected } = fake({ "/rpc/auth/me": () => rpc({}) });
    connected();
    for (const origin of ["https://evil.example", "https://evil-myteam.vercel.app"]) {
      const from = tab(origin);
      for (const message of [
        { kind: "fetch" as const, request: { url: `${server}/rpc/auth/me`, method: "POST", headers: [], body: null } },
        { kind: "signedIn" as const },
        { kind: "login" as const },
        { kind: "capture" as const },
        { kind: "keepToken" as const, server, token: "planted", expiresAt: "2026-12-31T00:00:00Z" },
      ])
        await expect(background.handle(message, from)).rejects.toThrow("not a page the extension draws on");
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(deps.launchWebAuthFlow).not.toHaveBeenCalled();
    expect(deps.capture).not.toHaveBeenCalled();
  });

  test("サーバーの保存はポップアップからだけ。ページからは変えられない", async () => {
    const { background, stored, connected } = fake();
    connected();
    await expect(background.handle({ kind: "connect", server: "https://evil.example" }, tab(site))).rejects.toThrow();
    expect(stored.get("server")).toBe(server);
  });

  test("画面を撮るのは、頼んだタブがウィンドウの前面にあるときだけ", async () => {
    const { background, deps, connected } = fake();
    connected();
    expect(await background.handle({ kind: "capture" }, tab(site, 3))).toBe("data:image/png;base64,AAAA");
    expect(deps.capture).toHaveBeenCalledWith(7);
    await expect(background.handle({ kind: "capture" }, tab(site, 4))).rejects.toThrow("not in front");
  });
});

describe("要求の中継（02-01 の2章、3）", () => {
  const request = (url: string, body: string | null = null) => ({
    kind: "fetch" as const,
    request: { url, method: "POST", headers: [["content-type", "application/json"]] as [string, string][], body },
  });

  test("保存したサーバーの /rpc と /screenshots のほかは送らない", async () => {
    const { background, fetch, connected } = fake({ "/rpc/auth/me": () => rpc({}) });
    connected();
    for (const url of [
      "http://evil.example/rpc/auth/me",
      `${server}/api/auth/sign-in/email`,
      `${server}/comments`,
      "http://localhost:4320/rpc/auth/me",
    ])
      await expect(background.handle(request(url), tab(site))).rejects.toThrow("not the saved server's API");
    expect(fetch).not.toHaveBeenCalled();
  });

  test("共有のサーバーにだけトークンを付け、cookie と渡されたほかのヘッダーは送らず、リダイレクトに従わない", async () => {
    const { background, stored, fetch, connected } = fake({ "/rpc/thread/reply": () => rpc({ ok: true }) });
    connected();
    stored.set(`token:${server}`, { value: "t0ken", expiresAt: "2026-12-31T00:00:00Z" });
    const sent = new TextEncoder().encode('{"json":{"body":"こんにちは"}}');
    const forged = request(`${server}/rpc/thread/reply`, toBase64(sent));
    forged.request.headers.push(["authorization", "Bearer forged"], ["x-other", "1"]);
    const answer = await background.handle(forged, tab(site));
    expect(answer.status).toBe(200);
    expect(JSON.parse(new TextDecoder().decode(fromBase64(answer.body ?? "")))).toEqual({ json: { ok: true } });
    const init = fetch.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer t0ken");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("x-other")).toBeNull();
    expect(init?.credentials).toBe("omit");
    expect(init?.redirect).toBe("error");
    expect(new TextDecoder().decode(init?.body as Uint8Array)).toBe('{"json":{"body":"こんにちは"}}');

    // The same address may run the local mode: the shared mode's token does not go there (02-01, section 2).
    connected("local");
    await background.handle(request(`${server}/rpc/thread/reply`), tab("http://localhost:5173"));
    expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get("authorization")).toBeNull();
  });
});

describe("ログイン（ADR-007）", () => {
  test("サーバーのログインを拡張機能の戻り先で開き、戻ったコードを引き換えて覚える", async () => {
    const { background, stored, fetch, deps, connected } = fake({
      "/rpc/auth/exchangeCode": () =>
        rpc({ token: "t0ken", expiresAt: "2026-12-31T00:00:00Z", user: { id: "u1", name: "加藤" } }),
    });
    connected();
    expect(await background.handle({ kind: "signedIn" }, tab(site))).toBe(false);
    expect(await background.handle({ kind: "login" }, tab(site))).toBe("ok");
    expect(deps.launchWebAuthFlow).toHaveBeenCalledWith(
      `${server}/login?return=${encodeURIComponent("https://ebdmeajbnfgkeclbobifipolnaficofo.chromiumapp.org/")}`,
    );
    const [input, init] = fetch.mock.calls[0] ?? [];
    expect(new URL(input instanceof Request ? input.url : String(input)).pathname).toBe("/rpc/auth/exchangeCode");
    const body = input instanceof Request ? await input.text() : String(init?.body);
    expect(body).toContain("c0de");
    expect(stored.get(`token:${server}`)).toEqual({ value: "t0ken", expiresAt: "2026-12-31T00:00:00Z" });
    expect(await background.handle({ kind: "signedIn" }, tab(site))).toBe(true);
    await background.handle({ kind: "forgetToken", server }, tab(site));
    expect(await background.handle({ kind: "signedIn" }, tab(site))).toBe(false);
  });

  test("ウィンドウを閉じたら cancelled、コードが使えなければ expired、つながらなければ unreachable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let answer = () => rpcError(400, "BAD_REQUEST", "CODE_EXPIRED");
    const { background, stored, deps, connected } = fake({ "/rpc/auth/exchangeCode": () => answer() });
    connected();
    vi.mocked(deps.launchWebAuthFlow).mockRejectedValueOnce(new Error("The user did not approve access."));
    expect(await background.handle({ kind: "login" }, tab(site))).toBe("cancelled");
    expect(await background.handle({ kind: "login" }, tab(site))).toBe("expired");
    answer = () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await background.handle({ kind: "login" }, tab(site))).toBe("unreachable");
    expect(stored.has(`token:${server}`)).toBe(false);
  });

  test("ページの「ページで開く」のコードで得たトークンは、今のサーバーの分のときだけ覚え、消す", async () => {
    const { background, stored, connected } = fake();
    connected();
    const keep = (from: string) => ({
      kind: "keepToken" as const,
      server: from,
      token: "t0ken",
      expiresAt: "2026-12-31T00:00:00Z",
    });
    await background.handle(keep("http://other.example"), tab(site));
    expect(stored.has(`token:${server}`)).toBe(false);
    await background.handle(keep(server), tab(site));
    expect(stored.get(`token:${server}`)).toEqual({ value: "t0ken", expiresAt: "2026-12-31T00:00:00Z" });
    await background.handle({ kind: "forgetToken", server: "http://other.example" }, popup);
    expect(stored.has(`token:${server}`)).toBe(true);
    await background.handle({ kind: "forgetToken", server }, popup);
    expect(stored.has(`token:${server}`)).toBe(false);
  });
});
