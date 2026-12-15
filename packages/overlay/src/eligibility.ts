// Whether wild-thread draws on this page (design-spec 6.1 状態, 02-01 section 2). The page matches the answer of
// site.check itself, so the server never learns which pages were opened (ADR-020).
import { localOriginOf } from "@wild-thread/contract/local-origin";
import { matchSiteUrl } from "@wild-thread/contract/site-url";
import type { SiteMemory } from "./storage";

export type Skip =
  | "file-page"
  | "not-set-up"
  | "server-itself"
  | "not-a-site-url"
  | "not-this-pc"
  | "refused"
  | "mode-changed"
  | "unreachable-no-memory";

/** A file:// page is not wild-thread's (ADR-024); the page stops before any request. */
export const isFilePage = (loc: Location = location) => loc.protocol === "file:";

/** The server's own pages, also under another of this PC's names (localhost:4310 opened as 127.0.0.1:4310). */
function isServerItself(pageOrigin: string, serverOrigin: string): boolean {
  if (pageOrigin === serverOrigin) return true;
  const page = localOriginOf(pageOrigin);
  const server = localOriginOf(serverOrigin);
  if (page === null || server === null) return false;
  const [p, q] = [new URL(page), new URL(server)];
  // An empty port is the scheme's own (80 or 443), so the scheme counts too.
  return p.protocol === q.protocol && p.port === q.port;
}

/**
 * Whether to draw on a page of `pageOrigin`, given what the server (or the memory of it) says. The shared mode draws
 * on pages under the site URLs, the local mode on this PC's origins; neither draws on the server's own pages.
 */
export function shouldDraw(site: SiteMemory, pageOrigin: string, serverOrigin: string): Skip | null {
  if (isServerItself(pageOrigin, serverOrigin)) return "server-itself";
  if (site.mode === "local") return localOriginOf(pageOrigin) === pageOrigin ? null : "not-this-pc";
  return matchSiteUrl(pageOrigin, site.siteUrls) ? null : "not-a-site-url";
}

/** For the console: why nothing shows (02-01, section 2). */
export const skipReasons: Record<Skip, string> = {
  "file-page": "file:// pages are not supported; serve the page from a local server",
  "not-set-up": "the server has not been set up yet",
  "server-itself": "this is the wild-thread server's own page",
  "not-a-site-url": "this page's origin is not one of the project's site URLs",
  "not-this-pc": "the local server only works on this PC's pages (localhost, 127.0.0.1, [::1])",
  refused: "the server refused to answer site.check (see the error above)",
  "mode-changed": "the server now runs in the other mode (shared or local); reload the page",
  "unreachable-no-memory": "the server cannot be reached and this page has not seen it before",
};
