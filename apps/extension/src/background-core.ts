// The background's work (02-01 section 2, flow 3; ADR-007), apart from the chrome APIs so that it can be tested: the
// saved server, site.check and what it answered, the token, the requests it relays, the sign-in and the screen grab.
// The token stays here: pages and the content script never read it, and a page gets the background's help only
// while it is one the extension draws on.
import { createApi, isUnreachable, logError, readHash, reasonOf } from "wild-thread/extension";
import { extensionDraws } from "./draws";
import {
  type Answer,
  type Connection,
  fromBase64,
  type LoginResult,
  type Message,
  type RelayedRequest,
  type RelayedResponse,
  toBase64,
  type Visit,
} from "./messages";
import { serverOrigin } from "./server-url";

export type Storage = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
};

export type BackgroundDeps = {
  /** chrome.storage.local. */
  storage: Storage;
  fetch: typeof fetch;
  now: () => number;
  /** chrome.identity.launchWebAuthFlow, interactive; resolves to the URL the flow ended at. */
  launchWebAuthFlow: (url: string) => Promise<string | undefined>;
  /** chrome.identity.getRedirectURL(): https://<ID>.chromiumapp.org/ */
  redirectUrl: () => string;
  /** The front tab of a window, now. */
  activeTabId: (windowId: number) => Promise<number | undefined>;
  /** chrome.tabs.captureVisibleTab of a window, as a PNG data URL. */
  capture: (windowId: number) => Promise<string>;
};

/**
 * Who sent a message: one of the extension's own pages (the popup), or a content script in a tab's top frame. `page`
 * is null for a page that is in no tab yet: Chrome loads the first page of a launchWebAuthFlow, of any extension, and
 * runs content scripts in it before it opens the sign-in window with the page in its tab.
 */
export type From = { extension: true } | { page: { origin: string; tabId: number; windowId: number } | null };

/** What is used of chrome.runtime's MessageSender. */
export type Sender = {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: { id?: number; windowId: number };
};

/** Null for a sender that gets no answer. `own` is this extension: its ID and the address its pages start with. */
export function fromOf(sender: Sender, own: { id: string; pages: string }): From | null {
  if (sender.id !== own.id) return null;
  // The popup's page, also when opened in a tab; content scripts never run in the extension's own pages.
  if (sender.url?.startsWith(own.pages)) return { extension: true };
  const tab = sender.tab;
  if (!tab) return { page: null };
  if (tab.id === undefined || sender.frameId !== 0 || !sender.origin) return null;
  return { page: { origin: sender.origin, tabId: tab.id, windowId: tab.windowId } };
}

type Site = { mode: "shared" | "local"; siteUrls: string[] };
type Token = { value: string; expiresAt: string };
/** The last site.check: when it was asked, and its answer (null: not set up, or not answered as a wild-thread server). */
type Memory = { checkedAt: number; site: Site | null };

/** A page outside what is remembered asks the server again only after this long (02-01 section 2, flow 3). */
export const refreshAfter = 60 * 60 * 1000;
/** No list remembered (a server not set up yet, or never answered): asked again sooner, so that はじめる shows soon. */
export const refreshEmptyAfter = 60 * 1000;

const serverKey = "server";
const memoryKey = (server: string) => `site:${server}`;
const tokenKey = (server: string) => `token:${server}`;

function isSite(value: unknown): value is Site {
  if (typeof value !== "object" || value === null) return false;
  const site = value as Record<string, unknown>;
  return (
    (site.mode === "shared" || site.mode === "local") &&
    Array.isArray(site.siteUrls) &&
    site.siteUrls.every((url) => typeof url === "string")
  );
}

function isMemory(value: unknown): value is Memory {
  if (typeof value !== "object" || value === null) return false;
  const memory = value as Record<string, unknown>;
  return typeof memory.checkedAt === "number" && (memory.site === null || isSite(memory.site));
}

function isToken(value: unknown): value is Token {
  if (typeof value !== "object" || value === null) return false;
  const token = value as Record<string, unknown>;
  return typeof token.value === "string" && typeof token.expiresAt === "string";
}

/** The relayed request's own headers that go on; the rest (authorization, cookies, anything else) does not. */
const relayedHeaders = ["content-type", "accept"];

export function createBackground(deps: BackgroundDeps) {
  async function savedServer(): Promise<string | null> {
    const value = await deps.storage.get(serverKey);
    return typeof value === "string" ? value : null;
  }
  async function memoryOf(server: string): Promise<Memory | null> {
    const value = await deps.storage.get(memoryKey(server));
    return isMemory(value) ? value : null;
  }
  async function token(server: string): Promise<Token | null> {
    const value = await deps.storage.get(tokenKey(server));
    return isToken(value) ? value : null;
  }
  const remember = (server: string, site: Site | null) =>
    deps.storage.set(memoryKey(server), { checkedAt: deps.now(), site } satisfies Memory);

  /**
   * The token goes only to a server in the shared mode; the local mode has none (02-01 section 2). Both modes may sit
   * at the same address on one PC (make dev, make dev-local), so a token kept from one must not reach the other.
   */
  async function bearer(server: string): Promise<string | null> {
    if ((await memoryOf(server))?.site?.mode !== "shared") return null;
    return (await token(server))?.value ?? null;
  }

  /**
   * Every request from here: without the admin's cookie for the server (ADR-005), and not following a redirect, which
   * would send a body (a comment) on to wherever it points. A server that answers with one shows as unreachable.
   */
  const send: typeof fetch = (input, init) => deps.fetch(input, { ...init, credentials: "omit", redirect: "error" });
  const api = (server: string) => createApi(server, () => null, send);

  async function check(): Promise<Connection> {
    const server = await savedServer();
    if (server === null) return { state: "none" };
    try {
      const answer = await api(server).site.check();
      // A server not set up yet is not remembered as one: pages are not drawn for it, also offline (design-spec 6.1).
      await remember(server, answer.needsSetup ? null : { mode: answer.mode, siteUrls: answer.siteUrls });
      return {
        state: "connected",
        server,
        mode: answer.mode,
        siteUrls: answer.siteUrls,
        projectName: answer.projectName,
        needsSetup: answer.needsSetup,
      };
    } catch (error) {
      const before = (await memoryOf(server))?.site ?? null;
      if (isUnreachable(error)) {
        // When it was last tried counts too, so that pages do not ask a stopped server at every turn.
        await remember(server, before);
        return { state: "offline", server, remembered: before };
      }
      logError("the server refused site.check", error);
      // As the page's script keeps its memory: one refusal (a proxy's, say) does not drop what the server said before.
      await remember(server, before);
      return { state: "refused", server, localOnly: reasonOf(error) === "LOCAL_ONLY" };
    }
  }

  /**
   * A page opened (or its 再試行): the server is asked when the page is one to draw on by what is remembered, or
   * when that is an hour old; other pages ask nothing, so the server does not hear of every page opened.
   */
  async function visit(origin: string): Promise<Visit> {
    const server = await savedServer();
    if (server === null) return null;
    const memory = await memoryOf(server);
    const fresh =
      memory !== null && deps.now() - memory.checkedAt < (memory.site === null ? refreshEmptyAfter : refreshAfter);
    if (fresh && !(memory.site && extensionDraws(memory.site, origin, server))) return null;
    const connection = await check();
    const site =
      connection.state === "connected"
        ? connection.needsSetup
          ? null
          : { mode: connection.mode, siteUrls: connection.siteUrls }
        : connection.state === "offline"
          ? connection.remembered
          : null;
    if (!site || !extensionDraws(site, origin, server)) return null;
    return { server, mode: site.mode, reachable: connection.state === "connected" };
  }

  /** Whether a page may use the background now: one the extension draws on, by what is remembered. */
  async function pageAllowed(origin: string): Promise<string | null> {
    const server = await savedServer();
    if (server === null) return null;
    const site = (await memoryOf(server))?.site;
    return site && extensionDraws(site, origin, server) ? server : null;
  }

  /** Only the saved server's API and screenshots: nothing else goes out with the token or from here at all. */
  async function relay(server: string, request: RelayedRequest): Promise<RelayedResponse> {
    const url = new URL(request.url);
    if (url.origin !== server || !(url.pathname.startsWith("/rpc/") || url.pathname.startsWith("/screenshots/")))
      throw new Error(`not the saved server's API: ${url.origin}${url.pathname}`);
    const given = new Headers(request.headers);
    const headers = new Headers();
    for (const name of relayedHeaders) {
      const value = given.get(name);
      if (value !== null) headers.set(name, value);
    }
    const auth = await bearer(server);
    if (auth) headers.set("authorization", `Bearer ${auth}`);
    const res = await send(url.href, {
      method: request.method,
      headers,
      body: request.body === null ? undefined : fromBase64(request.body),
    });
    const body = new Uint8Array(await res.arrayBuffer());
    return {
      status: res.status,
      statusText: res.statusText,
      headers: [...res.headers],
      body: body.length > 0 ? toBase64(body) : null,
    };
  }

  /** ログイン (ADR-007): the server's sign-in in a window of its own, back with a code for this extension. */
  async function login(server: string): Promise<LoginResult> {
    let back: string | undefined;
    try {
      back = await deps.launchWebAuthFlow(`${server}/login?return=${encodeURIComponent(deps.redirectUrl())}`);
    } catch (error) {
      // Closed by the person, or the sign-in could not be shown; the page stays as it was either way.
      logError("the sign-in window ended without signing in", error);
      return "cancelled";
    }
    const code = back && URL.canParse(back) ? readHash(new URL(back).hash)?.code : null;
    if (!code) return "cancelled";
    try {
      // From here the request's Origin is chrome-extension://<ID>, the origin the code was made for (02-01, section 5).
      const { token, expiresAt } = await api(server).auth.exchangeCode({ code });
      await deps.storage.set(tokenKey(server), { value: token, expiresAt } satisfies Token);
      return "ok";
    } catch (error) {
      if (isUnreachable(error)) return "unreachable";
      logError("the login code could not be used", error);
      return "expired";
    }
  }

  async function connect(value: string): Promise<Connection> {
    const server = serverOrigin(value);
    if (server === null) throw new Error("not an http(s) URL");
    await deps.storage.set(serverKey, server);
    return check();
  }

  /** Kept or dropped only for the server it came from: another may have been saved meanwhile. */
  async function setToken(server: string, value: Token | null): Promise<null> {
    if ((await savedServer()) !== server) return null;
    if (value) await deps.storage.set(tokenKey(server), value);
    else await deps.storage.remove(tokenKey(server));
    return null;
  }

  async function capture(page: { tabId: number; windowId: number }): Promise<string> {
    // The grab is of the window's front tab; a page in the back would get another tab's (another site's) screen.
    if ((await deps.activeTabId(page.windowId)) !== page.tabId) throw new Error("the tab is not in front");
    return deps.capture(page.windowId);
  }

  /** Answers a message, after making sure the sender may ask it. */
  async function handle<M extends Message>(message: M, from: From): Promise<Answer<M>> {
    const answer = async (): Promise<unknown> => {
      if ("extension" in from) {
        switch (message.kind) {
          case "server":
            return savedServer();
          case "check":
            return check();
          case "connect":
            return connect(message.server);
          case "forgetToken":
            return setToken(message.server, null);
          default:
            throw new Error(`not for an extension page: ${message.kind}`);
        }
      }
      const page = from.page;
      if (message.kind === "visit") return page && visit(page.origin);
      const server = page && (await pageAllowed(page.origin));
      if (!page || server === null) throw new Error("not a page the extension draws on");
      switch (message.kind) {
        case "fetch":
          return relay(server, message.request);
        case "signedIn":
          return (await token(server)) !== null;
        case "login":
          return login(server);
        case "keepToken":
          return setToken(message.server, { value: message.token, expiresAt: message.expiresAt });
        case "forgetToken":
          return setToken(message.server, null);
        case "capture":
          return capture(page);
        default:
          throw new Error(`not for a page: ${message.kind}`);
      }
    };
    return answer() as Promise<Answer<M>>;
  }

  return { handle };
}
