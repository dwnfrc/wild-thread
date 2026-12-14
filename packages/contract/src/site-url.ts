// Site URLs (design-spec 6.4, ADR-020). The server and the page-side code match against the same list, so both use
// these functions.

const isHttp = (url: URL) => url.protocol === "http:" || url.protocol === "https:";

type Parsed = { url: URL; hostname: string; origin: string };

/**
 * The URL with "*" read back in its hostname. Chromium's URL parser writes "*" in a hostname as "%2A" while Bun and
 * Node keep it, and the browser (the page side, the admin) and the server must agree. "%" cannot otherwise be in a
 * parsed hostname, so "%2A" always stands for "*".
 */
function parse(text: string): Parsed | null {
  try {
    const url = new URL(text);
    const star = (value: string) => value.replace(/%2a/gi, "*");
    return { url, hostname: star(url.hostname), origin: star(url.origin) };
  } catch {
    return null;
  }
}

/**
 * Turns what an owner typed into the stored form: the origin (scheme, host, port), dropping any path, query or hash.
 * Returns null when the text is not an http(s) URL, carries a user name or password, or has "*" outside the
 * hostname's first label.
 */
export function normalizeSiteUrl(input: string): string | null {
  const parsed = parse(input.trim());
  if (!parsed) return null;
  const { url } = parsed;
  if (!isHttp(url) || url.username !== "" || url.password !== "") return null;
  const [, ...rest] = parsed.hostname.split(".");
  if (rest.some((label) => label.includes("*"))) return null;
  return parsed.origin;
}

export type SiteUrlMatch = "exact" | "wildcard";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "*" stands for one or more characters inside the first label; the labels after it must be equal. */
function wildcardHostMatches(pattern: string, hostname: string): boolean {
  const cut = (host: string) => {
    const dot = host.indexOf(".");
    return dot < 0 ? [host, ""] : [host.slice(0, dot), host.slice(dot)];
  };
  const [patternFirst = "", patternRest] = cut(pattern);
  const [hostFirst = "", hostRest] = cut(hostname);
  if (patternRest !== hostRest) return false;
  const regex = new RegExp(`^${patternFirst.split("*").map(escapeRegExp).join("[^.]+")}$`);
  return regex.test(hostFirst);
}

/**
 * Whether a page's origin falls under the site URLs, comparing scheme, hostname and port. "exact" when a URL without
 * "*" matches, which takes precedence; "wildcard" when only URLs with "*" match; null otherwise (ADR-020 treats the
 * two kinds differently when handing out login codes).
 */
export function matchSiteUrl(origin: string, siteUrls: readonly string[]): SiteUrlMatch | null {
  const page = parse(origin);
  if (!page || !isHttp(page.url) || page.hostname.includes("*")) return null;
  let wildcard = false;
  for (const siteUrl of siteUrls) {
    const site = parse(siteUrl);
    if (!site || site.url.protocol !== page.url.protocol || site.url.port !== page.url.port) continue;
    if (!site.hostname.includes("*")) {
      if (site.hostname === page.hostname) return "exact";
    } else if (wildcardHostMatches(site.hostname, page.hostname)) {
      wildcard = true;
    }
  }
  return wildcard ? "wildcard" : null;
}
