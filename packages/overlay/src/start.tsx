// Starting wild-thread on a page (02-01, section 2): stop on file:// pages, ask the server for its mode and site URLs,
// decide whether to draw, then mount the shadow root and the app. The page side never throws into the page; reasons
// for not drawing go to the console. The extension's content script draws with the same `draw` (02-01 section 2,
// flow 3), with its background in place of the page's storage and requests.
import { render } from "@solidjs/web";
import { pageDictionaries, pickLocale } from "@wild-thread/i18n";
import { loadFonts, mountShadowRoot, PortalProvider, WordsProvider } from "@wild-thread/ui";
import { Errored } from "solid-js";
import { createApi, fetchScreenshot, isUnreachable, logError, reasonOf } from "./api";
import { Overlay, type OverlayProps } from "./app";
import { isFilePage, type Skip, shouldDraw, skipReasons } from "./eligibility";
import { clearHash, type HashRequest, hashWithout, readHash } from "./hash";
import { captureAround } from "./screenshot";
import { forgetToken, readSite, readToken, rememberSite, rememberToken, type SiteMemory } from "./storage";
import { overlayStyleSheet } from "./styles";

export type StartOptions = {
  /** The wild-thread server's URL; only its origin is used. */
  server: string;
};

type Global = { server: string };

declare global {
  interface Window {
    /** wild-thread's one global (ADR-018): set once it starts, so a second copy on the same page stays quiet. */
    __wildThread?: Global;
  }
}

export const logSkip = (why: Skip) => console.info(`[wild-thread] not shown: ${skipReasons[why]}`);

/** What differs between the page's script and the extension: where the token lives, how requests and screenshots go. */
export type Platform = Pick<
  OverlayProps,
  "signedIn" | "forgetToken" | "exchangeCode" | "login" | "fetchScreenshot" | "capture"
>;

export type DrawOptions = {
  server: string;
  mode: SiteMemory["mode"];
  api: OverlayProps["api"];
  hash: HashRequest | null;
  startOffline: boolean;
  /** Where fonts.css and its files are (ADR-009). */
  fonts: string | URL;
  platform: Platform;
  /** 再試行 asks the server again: draw, still offline, or why the page no longer qualifies. */
  recheck: () => Promise<"draw" | "offline" | Skip>;
};

export type Drawn = {
  /** <wild-thread-root>. */
  host: HTMLElement;
  dispose: () => void;
};

export function draw(options: DrawOptions): Drawn {
  const locale = pickLocale(navigator.languages ?? [navigator.language]);
  const mount = mountShadowRoot({ lang: locale });
  mount.root.adoptedStyleSheets = [...mount.root.adoptedStyleSheets, overlayStyleSheet()];
  void loadFonts(options.fonts);

  let stopReason: Skip | null = null;
  let disposed = false;
  let unrender = () => {};
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unrender();
    mount.dispose();
  };
  unrender = render(
    () => (
      <WordsProvider locale={locale} dictionaries={pageDictionaries}>
        <PortalProvider mount={mount.portal}>
          {/* Something wild-thread did not expect stops wild-thread alone, never the page (02-01, section 11). */}
          <Errored
            fallback={(error) => {
              logError("the page-side screens stopped", error());
              return null;
            }}
          >
            <Overlay
              server={options.server}
              mode={options.mode}
              api={options.api}
              host={mount.host}
              {...options.platform}
              hash={options.hash}
              startOffline={options.startOffline}
              recheck={async () => {
                const again = await options.recheck();
                if (again === "draw" || again === "offline") return again;
                stopReason = again;
                return "skip";
              }}
              stop={() => {
                if (stopReason) logSkip(stopReason);
                dispose();
              }}
            />
          </Errored>
        </PortalProvider>
      </WordsProvider>
    ),
    mount.app,
  );
  return { host: mount.host, dispose };
}

type Checked = { site: SiteMemory; reachable: boolean } | { skip: Skip };

async function check(server: string, api: ReturnType<typeof createApi>): Promise<Checked> {
  try {
    const answer = await api.site.check();
    // A server not set up yet is not remembered: offline, the page must not show it as one (design-spec 6.1).
    if (answer.needsSetup) return { skip: "not-set-up" };
    const site: SiteMemory = { mode: answer.mode, siteUrls: answer.siteUrls };
    rememberSite(server, site);
    return { site, reachable: true };
  } catch (error) {
    if (!isUnreachable(error)) {
      // The local server answers LOCAL_ONLY to pages that are not on this PC; anything else is logged as it came.
      if (reasonOf(error) === "LOCAL_ONLY") return { skip: "not-this-pc" };
      logError("the server refused site.check", error);
      return { skip: "refused" };
    }
    const remembered = readSite(server);
    if (!remembered) return { skip: "unreachable-no-memory" };
    return { site: remembered, reachable: false };
  }
}

/**
 * The sign-in's address for coming back to this page (02-01, section 2): the page's own hash is kept as written, and
 * the thread to open comes back with the login code.
 */
function loginUrl(server: string, threadId: string | null): string {
  const page = new URL(location.href);
  const parts = [hashWithout(location.hash).slice(1), threadId ? `wild-thread=${threadId}` : ""].filter(
    (part) => part !== "",
  );
  page.hash = parts.join("&");
  return `${server}/login?return=${encodeURIComponent(page.href)}`;
}

async function run(server: string): Promise<void> {
  // The token goes only to a server in the shared mode; the local mode has none (02-01 section 2). Both modes may sit
  // at the same address on one PC (make dev, make dev-local), so a token kept from one must not reach the other.
  let mode: SiteMemory["mode"] | null = null;
  const token = () => (mode === "shared" ? readToken(server) : null);
  const api = createApi(server, token);
  // Read and taken off the URL before the first request: while site.check is on its way, the page's own scripts run
  // (load, analytics, session recording) and could copy a login code from location (02-01, section 2). When nothing
  // is drawn, the code is simply dropped.
  const hash = readHash(location.hash);
  if (hash) clearHash();
  const checked = await check(server, api);
  if ("skip" in checked) return logSkip(checked.skip);
  const why = shouldDraw(checked.site, location.origin, server);
  if (why) return logSkip(why);
  mode = checked.site.mode;

  draw({
    server,
    mode: checked.site.mode,
    api,
    hash,
    startOffline: !checked.reachable,
    fonts: new URL("/assets/fonts/", server),
    platform: {
      signedIn: () => token() !== null,
      forgetToken: () => forgetToken(server),
      exchangeCode: async (code) => {
        try {
          const { token, expiresAt } = await api.auth.exchangeCode({ code });
          rememberToken(server, { value: token, expiresAt });
          return "ok";
        } catch (error) {
          if (isUnreachable(error)) return "unreachable";
          logError("the login code could not be used", error);
          return "expired";
        }
      },
      // The page is left for the sign-in, which comes back to it with a login code.
      login: (threadId) => {
        location.assign(loginUrl(server, threadId));
        return new Promise(() => {});
      },
      fetchScreenshot: (threadId) => fetchScreenshot(server, threadId, token()),
      capture: captureAround,
    },
    recheck: async () => {
      const again = await check(server, api);
      if ("skip" in again) return again.skip;
      // The token, the menu and what is drawn all follow the mode the page started with.
      const stop =
        shouldDraw(again.site, location.origin, server) ??
        (again.site.mode !== checked.site.mode ? "mode-changed" : null);
      if (stop) return stop;
      return again.reachable ? "draw" : "offline";
    },
  });
}

/** Starts wild-thread once per page; later calls (a second script tag, the npm package too) do nothing. */
export function start(options: StartOptions): void {
  try {
    if (window.__wildThread) return;
    if (isFilePage()) {
      logSkip("file-page");
      return;
    }
    const server = new URL(options.server).origin;
    window.__wildThread = { server };
    const go = () => {
      run(server).catch((error: unknown) => logError("could not start", error));
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go, { once: true });
    else go();
  } catch (error) {
    logError("could not start", error);
  }
}
