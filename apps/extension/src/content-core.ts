// The content script's work (02-01 section 2, flow 3): on a page the extension draws on (extensionDraws), draw the
// page's screens as the page's own script would, with the background in place of the page's storage and requests.
// The background decides from what it remembers; the server never learns which pages were open.
import {
  type Api,
  captureFromScreen,
  clearHash,
  createApi,
  type Drawn,
  draw,
  fetchScreenshot,
  isFilePage,
  isUnreachable,
  logError,
  readHash,
  type Skip,
} from "wild-thread/extension";
import { type Answer, fromBase64, type RelayedRequest, type Send, toBase64, type Visit } from "./messages";

export type ContentDeps = {
  send: Send;
  /** chrome.runtime.getURL("/fonts/"): the extension's fonts, at the per-session address (use_dynamic_url). */
  fonts: string;
  /**
   * Whether the extension has gone away (an update, or turned off): `send` fails from then on. It has to be asked,
   * since WXT notices only then: onInvalidated does not report it.
   */
  gone: () => boolean;
  /**
   * Takes the drawing's dispose, which runs when a newer copy of this script starts on the page. When the extension
   * goes away, the drawing stays until the page is reloaded.
   */
  onInvalidated: (dispose: () => void) => void;
};

/** The page's own script or npm package draws here already (its root, not ours): the extension keeps out. */
const pageDraws = (ours: Element | null) =>
  [...document.querySelectorAll("wild-thread-root")].some((root) => root !== ours);

/**
 * Resolves once the page is shown. Chrome loads some pages ahead of a visit (prerendering): until then such a page is
 * not its tab's, so the background refuses it, and it may never be shown at all.
 */
function shown(): Promise<void> {
  // Chrome only, so not in the DOM's types.
  if (!(document as Document & { prerendering?: boolean }).prerendering) return Promise.resolve();
  return new Promise((resolve) => document.addEventListener("prerenderingchange", () => resolve(), { once: true }));
}

/** fetch through the background, which adds the token: requests made here would carry the page's origin. */
export function relayFetch(send: Send): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const body = request.body ? new Uint8Array(await request.arrayBuffer()) : null;
    const relayed: RelayedRequest = {
      url: request.url,
      method: request.method,
      headers: [...request.headers],
      body: body && body.length > 0 ? toBase64(body) : null,
    };
    let answer: Answer<{ kind: "fetch"; request: RelayedRequest }>;
    try {
      answer = await send({ kind: "fetch", request: relayed });
    } catch (error) {
      // As fetch fails when there is no answer: the screens show サーバーにつながらない.
      throw new TypeError(`Failed to fetch (${error instanceof Error ? error.message : String(error)})`);
    }
    const nullBody = [101, 204, 205, 304].includes(answer.status);
    return new Response(nullBody || answer.body === null ? null : fromBase64(answer.body), {
      status: answer.status,
      statusText: answer.statusText,
      headers: answer.headers,
    });
  };
}

function recheckOf(visit: Visit, server: string, mode: "shared" | "local"): "draw" | "offline" | Skip {
  // No longer a page to draw on, or another server was saved meanwhile.
  if (visit === null || visit.server !== server) return "not-a-site-url";
  // The token, the menu and what is drawn all follow the mode the page started with.
  if (visit.mode !== mode) return "mode-changed";
  return visit.reachable ? "draw" : "offline";
}

export async function runContent(deps: ContentDeps): Promise<void> {
  await shown();
  // The page may have waited for minutes.
  if (deps.gone()) return;
  if (isFilePage() || pageDraws(null)) return;
  // Read before asking anything, but taken off the URL only once the extension draws: on other pages (one matched only
  // through "*", say) the page's own script may still start later and need it (02-01 section 2, flow 3).
  const hash = readHash(location.hash);
  const found = await deps.send({ kind: "visit" });
  // The page's own screens may have come while the background was asked.
  if (found === null || pageDraws(null)) return;
  if (hash) clearHash();
  const { server, mode } = found;

  let signedIn = mode === "shared" && (await deps.send({ kind: "signedIn" }));
  const api: Api = createApi(server, () => null, relayFetch(deps.send));
  // The page's login code (ページで開く) was made for this page's origin, so it is exchanged from here, the one request
  // that does not go through the background (02-01 section 2, flow 3); the token then goes to the background.
  const fromPage = createApi(server, () => null);
  // A second ログイン while the window is open waits for the same sign-in.
  let signingIn: Promise<"ok" | "cancelled" | "unreachable"> | null = null;

  const drawn: Drawn = draw({
    server,
    mode,
    api,
    hash,
    startOffline: !found.reachable,
    fonts: deps.fonts,
    platform: {
      signedIn: () => signedIn,
      forgetToken: () => {
        signedIn = false;
        deps
          .send({ kind: "forgetToken", server })
          .catch((error: unknown) => logError("could not drop the token", error));
      },
      exchangeCode: async (code) => {
        try {
          const { token, expiresAt } = await fromPage.auth.exchangeCode({ code });
          await deps.send({ kind: "keepToken", server, token, expiresAt });
          signedIn = true;
          return "ok";
        } catch (error) {
          if (isUnreachable(error)) return "unreachable";
          logError("the login code could not be used", error);
          return "expired";
        }
      },
      login: () => {
        signingIn ??= deps
          .send({ kind: "login" })
          .then((result) => {
            if (result === "ok") signedIn = true;
            return result === "ok" || result === "unreachable" ? result : "cancelled";
          })
          .catch((error: unknown) => {
            logError("could not sign in", error);
            return "cancelled" as const;
          })
          .finally(() => {
            signingIn = null;
          });
        return signingIn;
      },
      fetchScreenshot: (threadId) => fetchScreenshot(server, threadId, null, relayFetch(deps.send)),
      capture: (place, host, style) => captureFromScreen(place, host, style, () => deps.send({ kind: "capture" })),
    },
    recheck: async () => recheckOf(await deps.send({ kind: "visit" }), server, mode),
  });

  // The page's own screens came after all (they wait for their own site.check): they are the page's choice. A page
  // whose own screens start only after this script ran has lost its link's thread and code to the extension by then
  // (02-01 section 2, flow 3).
  const watch = new MutationObserver(() => {
    if (!pageDraws(drawn.host)) return;
    watch.disconnect();
    drawn.dispose();
  });
  watch.observe(document.body, { childList: true });
  deps.onInvalidated(() => {
    watch.disconnect();
    drawn.dispose();
  });
}
