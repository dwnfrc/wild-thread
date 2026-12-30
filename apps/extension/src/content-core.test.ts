import { afterEach, describe, expect, test, vi } from "vitest";
import { relayFetch, runContent } from "./content-core";
import { fromBase64, type Message, type Send, toBase64, type Visit } from "./messages";

const server = "http://localhost:4310";

function fakeSend(visit: Visit, signedIn = false) {
  const asked: Message[] = [];
  const send = vi.fn(async (message: Message) => {
    asked.push(message);
    switch (message.kind) {
      case "visit":
        return visit;
      case "signedIn":
        return signedIn;
      case "fetch":
        return { status: 200, statusText: "OK", headers: [], body: toBase64(new TextEncoder().encode('{"json":{}}')) };
      default:
        return null;
    }
  }) as unknown as Send;
  return { send, asked };
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  for (const root of document.querySelectorAll("wild-thread-root")) root.remove();
  history.replaceState(null, "", "/");
  Reflect.deleteProperty(document, "prerendering");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function start(send: Send, gone = () => false) {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const fonts = "chrome-extension://dynamic/fonts/";
  await runContent({ send, fonts, gone, onInvalidated: (dispose) => (stop = dispose) });
}

/** A page Chrome loads ahead of a visit; the function returned shows it. */
function prerender() {
  const set = (value: boolean) => Object.defineProperty(document, "prerendering", { value, configurable: true });
  set(true);
  return () => {
    set(false);
    document.dispatchEvent(new Event("prerenderingchange"));
  };
}

const roots = () => document.querySelectorAll("wild-thread-root");

describe("描くかどうか（02-01 の2章、3）", () => {
  test("background が描くと答えたページに描く。ページの側の画面が現れたら外す", async () => {
    await start(fakeSend({ server, mode: "shared", reachable: true }).send);
    expect(roots()).toHaveLength(1);
    // The page's own script (or npm package) mounts its root after its site.check.
    document.body.append(document.createElement("wild-thread-root"));
    await vi.waitFor(() => expect(roots()).toHaveLength(1));
    expect(roots()[0]?.shadowRoot).toBeNull();
  });

  test("ページの側の画面がすでにあれば描かず、何も聞かない", async () => {
    document.body.append(document.createElement("wild-thread-root"));
    const { send, asked } = fakeSend({ server, mode: "shared", reachable: true });
    await start(send);
    expect(asked).toEqual([]);
    expect(roots()).toHaveLength(1);
  });

  test("事前レンダリングされたページは、表示されてから background に聞いて描く", async () => {
    const show = prerender();
    const { send, asked } = fakeSend({ server, mode: "shared", reachable: true });
    const started = start(send);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked).toEqual([]);
    show();
    await started;
    expect(asked[0]).toEqual({ kind: "visit" });
    expect(roots()).toHaveLength(1);
  });

  test("表示を待つ間に拡張機能が更新されるかオフになったページは、background に聞かずに終わる", async () => {
    const show = prerender();
    const { send, asked } = fakeSend({ server, mode: "shared", reachable: true });
    let gone = false;
    const started = start(send, () => gone);
    gone = true;
    show();
    await started;
    expect(asked).toEqual([]);
    expect(roots()).toHaveLength(0);
  });

  test("描かないと答えたページには描かない", async () => {
    await start(fakeSend(null).send);
    expect(roots()).toHaveLength(0);
  });

  test("つながらなくても、覚えた答えで描く（つながらない表示）。ローカルも描く", async () => {
    await start(fakeSend({ server, mode: "shared", reachable: false }).send);
    expect(roots()).toHaveLength(1);
    stop?.();
    await start(fakeSend({ server, mode: "local", reachable: true }).send);
    expect(roots()).toHaveLength(1);
  });
});

test("「ページで開く」のコードは、ハッシュから消し、ページのオリジンから引き換えて、トークンを background に渡す", async () => {
  history.replaceState(null, "", "/pricing#tab=2&wild-thread-code=c0de");
  const pageFetch = vi.fn(
    async (_input: RequestInfo | URL) =>
      new Response(JSON.stringify({ json: { token: "t0ken", expiresAt: "2026-12-31T00:00:00Z", user: {} } }), {
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", pageFetch);
  const { send, asked } = fakeSend({ server, mode: "shared", reachable: true });
  await start(send);
  expect(location.hash).toBe("#tab=2");
  await vi.waitFor(() =>
    expect(asked).toContainEqual({ kind: "keepToken", server, token: "t0ken", expiresAt: "2026-12-31T00:00:00Z" }),
  );
  // The fonts come from the extension; of the server, only the code's exchange is asked from the page.
  const toServer = () =>
    pageFetch.mock.calls
      .map(([input]) => new URL(input instanceof Request ? input.url : String(input)))
      .filter((url) => url.origin === server)
      .map((url) => url.pathname);
  expect(toServer()).toEqual(["/rpc/auth/exchangeCode"]);
  // Everything else goes through the background.
  await vi.waitFor(() => expect(asked.some((m) => m.kind === "fetch")).toBe(true));
  expect(toServer()).toEqual(["/rpc/auth/exchangeCode"]);
});

describe("relayFetch", () => {
  test("本文を base64 で渡し、答えを Response に戻す", async () => {
    const asked: Message[] = [];
    const send = (async (message: Message) => {
      asked.push(message);
      return { status: 201, statusText: "Created", headers: [["x-a", "1"]], body: toBase64(new Uint8Array([1, 2, 3])) };
    }) as unknown as Send;
    const res = await relayFetch(send)(`${server}/rpc/thread/create`, { method: "POST", body: "本文" });
    const message = asked[0];
    expect(message?.kind).toBe("fetch");
    if (message?.kind !== "fetch") return;
    expect(message.request.method).toBe("POST");
    expect(new TextDecoder().decode(fromBase64(message.request.body ?? ""))).toBe("本文");
    expect(res.status).toBe(201);
    expect(res.headers.get("x-a")).toBe("1");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  test("background が答えなければ、fetch と同じく TypeError（サーバーにつながらない）", async () => {
    const send = (async () => {
      throw new Error("Could not establish connection");
    }) as unknown as Send;
    await expect(relayFetch(send)(`${server}/rpc/auth/me`, { method: "POST" })).rejects.toBeInstanceOf(TypeError);
  });

  test("204 は本文なし", async () => {
    const send = (async () => ({ status: 204, statusText: "No Content", headers: [], body: null })) as unknown as Send;
    const res = await relayFetch(send)(`${server}/screenshots/x.webp`);
    expect(res.status).toBe(204);
  });
});
