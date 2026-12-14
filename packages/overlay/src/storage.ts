// What the page remembers per server, in the page origin's localStorage under `wild-thread:<server origin>`
// (02-01, section 2): the bearer token (ADR-005) and the last site.check answer, used when the server cannot be
// reached. Storage can be off or full; then nothing is remembered and nothing breaks.

export type SiteMemory = { mode: "shared" | "local"; siteUrls: string[] };
export type TokenMemory = { value: string; expiresAt: string };
type Stored = { token?: TokenMemory; site?: SiteMemory };

const keyOf = (server: string) => `wild-thread:${server}`;

/**
 * The token also lives here, for a page whose storage refuses writes: without it the sign-in would end signed out
 * every time (the code is used up). It lasts until the page is left.
 */
const tokens = new Map<string, TokenMemory>();

function isSite(value: unknown): value is SiteMemory {
  if (typeof value !== "object" || value === null) return false;
  const site = value as Record<string, unknown>;
  return (
    (site.mode === "shared" || site.mode === "local") &&
    Array.isArray(site.siteUrls) &&
    site.siteUrls.every((url) => typeof url === "string")
  );
}

function isToken(value: unknown): value is TokenMemory {
  if (typeof value !== "object" || value === null) return false;
  const token = value as Record<string, unknown>;
  return typeof token.value === "string" && typeof token.expiresAt === "string";
}

function read(server: string): Stored {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(keyOf(server)) ?? "null");
    if (typeof parsed !== "object" || parsed === null) return {};
    const stored = parsed as Record<string, unknown>;
    return {
      token: isToken(stored.token) ? stored.token : undefined,
      site: isSite(stored.site) ? stored.site : undefined,
    };
  } catch {
    return {};
  }
}

function write(server: string, change: (stored: Stored) => Stored): void {
  try {
    const next = change(read(server));
    if (!next.token && !next.site) localStorage.removeItem(keyOf(server));
    else localStorage.setItem(keyOf(server), JSON.stringify(next));
  } catch {
    // Storage is off or full: the page still works, it only forgets.
  }
}

export function readSite(server: string): SiteMemory | null {
  return read(server).site ?? null;
}

export function rememberSite(server: string, site: SiteMemory): void {
  write(server, (stored) => ({ ...stored, site: { mode: site.mode, siteUrls: [...site.siteUrls] } }));
}

/**
 * The token. Its expiry from the exchange is not checked here: the server extends a session that is in use (02-01
 * section 7), so the server decides, and a refused token is forgotten then (NOT_SIGNED_IN).
 */
export function readToken(server: string): string | null {
  return read(server).token?.value ?? tokens.get(server)?.value ?? null;
}

export function rememberToken(server: string, token: TokenMemory): void {
  tokens.set(server, { value: token.value, expiresAt: token.expiresAt });
  write(server, (stored) => ({ ...stored, token: { value: token.value, expiresAt: token.expiresAt } }));
}

export function forgetToken(server: string): void {
  tokens.delete(server);
  write(server, ({ site }) => ({ site }));
}
