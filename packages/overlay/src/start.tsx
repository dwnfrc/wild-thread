// Starting wild-thread on a page (02-01, section 2): stop on file:// pages, ask the server for its mode and site URLs,
// decide whether to draw, then mount the shadow root and the app. The page side never throws into the page; reasons
// for not drawing go to the console.
import { render } from "@solidjs/web";
import { pageDictionaries, pickLocale } from "@wild-thread/i18n";
import { loadFonts, mountShadowRoot, PortalProvider, WordsProvider } from "@wild-thread/ui";
import { Errored } from "solid-js";
import { createApi, isUnreachable, logError, reasonOf } from "./api";
import { Overlay } from "./app";
import { isFilePage, type Skip, shouldDraw, skipReasons } from "./eligibility";
import { clearHash, readHash } from "./hash";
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

const skip = (why: Skip) => console.info(`[wild-thread] not shown: ${skipReasons[why]}`);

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
  if ("skip" in checked) return skip(checked.skip);
  const why = shouldDraw(checked.site, location.origin, server);
  if (why) return skip(why);
  mode = checked.site.mode;

  const locale = pickLocale(navigator.languages ?? [navigator.language]);
  const mount = mountShadowRoot({ lang: locale });
  mount.root.adoptedStyleSheets = [...mount.root.adoptedStyleSheets, overlayStyleSheet()];
  void loadFonts(new URL("/assets/fonts/", server));

  let stopReason: Skip | null = null;
  const dispose = render(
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
              server={server}
              mode={checked.site.mode}
              api={api}
              host={mount.host}
              token={token}
              forgetToken={() => forgetToken(server)}
              exchangeCode={async (code) => {
                try {
                  const { token, expiresAt } = await api.auth.exchangeCode({ code });
                  rememberToken(server, { value: token, expiresAt });
                  return "ok";
                } catch (error) {
                  if (isUnreachable(error)) return "unreachable";
                  logError("the login code could not be used", error);
                  return "expired";
                }
              }}
              hash={hash}
              startOffline={!checked.reachable}
              recheck={async () => {
                const again = await check(server, api);
                if ("skip" in again) {
                  stopReason = again.skip;
                  return "skip";
                }
                // The token, the menu and what is drawn all follow the mode the page started with.
                stopReason =
                  shouldDraw(again.site, location.origin, server) ??
                  (again.site.mode !== checked.site.mode ? "mode-changed" : null);
                if (stopReason) return "skip";
                return again.reachable ? "draw" : "offline";
              }}
              stop={() => {
                if (stopReason) skip(stopReason);
                dispose();
                mount.dispose();
              }}
            />
          </Errored>
        </PortalProvider>
      </WordsProvider>
    ),
    mount.app,
  );
}

/** Starts wild-thread once per page; later calls (a second script tag, the npm package too) do nothing. */
export function start(options: StartOptions): void {
  try {
    if (window.__wildThread) return;
    if (isFilePage()) {
      skip("file-page");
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
