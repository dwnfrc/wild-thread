// 開く環境 (design-spec 6.3): the site URL that "ページで開く" opens a comment on, and how it is opened (02-01,
// section 2, item 5; section 7).
import { localOriginOf, matchSiteUrl } from "@wild-thread/contract";

/** The choice is kept in the browser, per admin origin (design-spec 6.3: 前回選んだものをブラウザに覚えておく). */
export const environmentKey = "wild-thread:environment";

const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : null);

/** Site URLs a comment can be opened on: those without "*". */
export function environmentsOf(siteUrls: readonly string[]): string[] {
  return siteUrls.filter((url) => !url.includes("*") && originOf(url) !== null);
}

/** How a 開く環境 reads: its host ("staging.example.com", "localhost:5173"). */
export const environmentLabel = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

/**
 * The 開く環境 for a list opened from the comment list on a page (`from` is that page's origin; design-spec 6.3).
 * - shared: the site URL that covers the page without "*"; under a "*" only, the page's origin for this visit
 *   (`temporary`). A page no site URL covers is ignored: `from` is in the URL, so anyone can put anything there.
 * - local: any origin of this PC but the admin's own, added to the site URLs when not there yet (`register`, ADR-024).
 */
export function environmentFrom(
  from: string | null,
  mode: "shared" | "local",
  siteUrls: readonly string[],
  adminOrigin: string,
): { url: string; temporary: boolean; register: boolean } | null {
  if (from === null) return null;
  if (mode === "local") {
    const origin = localOriginOf(from);
    if (origin === null || origin === adminOrigin) return null;
    const known = environmentsOf(siteUrls).some((url) => originOf(url) === origin);
    return { url: origin, temporary: false, register: !known };
  }
  const origin = originOf(from);
  if (origin === null) return null;
  const match = matchSiteUrl(origin, siteUrls);
  if (match === "exact") {
    const url = environmentsOf(siteUrls).find((u) => originOf(u) === origin);
    return url ? { url, temporary: false, register: false } : null;
  }
  return match === "wildcard" ? { url: origin, temporary: true, register: false } : null;
}

/** The page's own origin when given, else the remembered choice while it is still a site URL, else the first one. */
export function pickEnvironment(options: readonly string[], remembered: string | null, from: string | null) {
  if (from !== null) return from;
  if (remembered !== null && options.includes(remembered)) return remembered;
  return options[0] ?? null;
}

/**
 * The URL that opens a comment on a page: `<環境><パス>#wild-thread=<id>`. Null unless the path stays on the
 * environment's origin (02-01, section 7: a path like "@evil.example/" must not open another site).
 */
export function pageUrl(environment: string, pagePath: string, threadId: string): string | null {
  const base = originOf(environment);
  if (base === null || !URL.canParse(pagePath, environment)) return null;
  const url = new URL(pagePath, environment);
  if (url.origin !== base) return null;
  url.hash = `wild-thread=${threadId}`;
  return url.href;
}

/** A login code goes with the URL only in the shared mode, when a site URL without "*" covers it (ADR-020). */
export function wantsLoginCode(mode: "shared" | "local", environment: string, siteUrls: readonly string[]): boolean {
  const origin = originOf(environment);
  return mode === "shared" && origin !== null && matchSiteUrl(origin, siteUrls) === "exact";
}
