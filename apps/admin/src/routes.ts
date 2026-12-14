// Which screen a path opens, or where it sends instead (02-01, section 4; design-spec 6.7). A pure function of what
// site.check and auth.me said, so the rules can be tested without a browser.
import type { Role } from "@wild-thread/contract";

export type Known = {
  mode: "shared" | "local";
  needsSetup: boolean;
  /** Signed in (shared), or the local owner. */
  user: { role: Role } | null;
};

/**
 * A path inside the admin for `next` (design-spec 6.7: back to the screen that was opened); others are ignored. It is
 * parsed as a URL, as the browser will: tabs and newlines vanish there, so "/\t/evil.example" is another host.
 */
export function safeNext(next: string | null, origin = "http://admin.invalid"): string | null {
  if (!next?.startsWith("/")) return null;
  if (!URL.canParse(next, origin)) return null;
  const url = new URL(next, origin);
  // "/.//evil.example" and the like come out as "//evil.example", which pushState would read as another host.
  if (url.origin !== origin || url.pathname.startsWith("//")) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

export type Screen = "login" | "setup" | "invite" | "comments" | "settings";
export type Route = { screen: Screen } | { redirect: string };

const withQuery = (path: string, query: URLSearchParams) => {
  const text = query.toString();
  return text ? `${path}?${text}` : path;
};

export function route(path: string, query: URLSearchParams, known: Known): Route {
  if (known.needsSetup) return path === "/setup" ? { screen: "setup" } : { redirect: "/setup" };
  if (path === "/setup") return { redirect: known.mode === "local" ? "/comments" : "/login" };
  if (known.mode === "local") {
    if (path === "/" || path === "/login" || path.startsWith("/invite/")) return { redirect: "/comments" };
  }
  if (path.startsWith("/invite/")) return { screen: "invite" };
  if (path === "/") return { redirect: known.user ? "/comments" : "/login" };
  if (path === "/login") {
    // Signed in and not on the way back to a page: go where the sign-in would have gone.
    if (known.user && !query.has("return")) return { redirect: safeNext(query.get("next")) ?? "/comments" };
    return { screen: "login" };
  }
  if (path === "/comments" || path === "/settings") {
    if (!known.user) return { redirect: `/login?${new URLSearchParams({ next: withQuery(path, query) })}` };
    // Members and guests who open the settings see the comments (design-spec 6.7).
    if (path === "/settings" && known.user.role !== "owner") return { redirect: "/comments" };
    return { screen: path === "/comments" ? "comments" : "settings" };
  }
  return { redirect: "/" };
}
