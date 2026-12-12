// CORS (02-01, section 7): the shared mode allows origins under the site URLs (ADR-020), the local mode origins of
// this PC (ADR-024). Credentials are never allowed: the page side sends a bearer token, and cookies belong to the
// admin on the server's own origin.
import { localOriginOf, matchSiteUrl } from "@wild-thread/contract";
import { asc } from "drizzle-orm";
import type { Mode } from "./config";
import type { Db } from "./db/client";
import * as t from "./db/schema";
import type { Logger } from "./log";

export type CorsPolicy = {
  /**
   * "any": every origin (no credentials anyway). "site": origins under the site URLs. The local mode reads both as
   * the origins of this PC.
   */
  allow: "any" | "site";
  methods: string;
};

/** Which paths answer other origins at all; null for the rest (the admin, /api/auth, /healthz). */
export function corsPolicyFor(pathname: string): CorsPolicy | null {
  if (pathname === "/rpc/site/check") return { allow: "any", methods: "POST" };
  if (pathname.startsWith("/assets/fonts/")) return { allow: "any", methods: "GET" };
  if (pathname.startsWith("/rpc/")) return { allow: "site", methods: "POST" };
  if (pathname.startsWith("/screenshots/")) return { allow: "site", methods: "GET" };
  return null;
}

export type CorsDeps = { db: Db; log: Logger; publicOrigin: string; mode: Mode };

const siteUrls = (db: Db) =>
  db
    .select({ url: t.projectUrl.url })
    .from(t.projectUrl)
    .orderBy(asc(t.projectUrl.id))
    .all()
    .map((row) => row.url);

/**
 * The CORS headers for a request, and whether it is a preflight to answer at once. Requests without an Origin, from
 * the server's own origin, or from an extension's background (not subject to CORS, ADR-007) get none. In the local
 * mode the paths open to every origin are open to this PC's origins only.
 */
export function corsFor(
  request: Request,
  deps: CorsDeps,
): { headers: Record<string, string>; preflight: boolean } | null {
  const url = new URL(request.url);
  const policy = corsPolicyFor(url.pathname);
  const origin = request.headers.get("origin");
  if (!policy || origin === null || origin === deps.publicOrigin || origin.startsWith("chrome-extension://")) {
    return null;
  }
  const preflight = request.method === "OPTIONS" && request.headers.has("access-control-request-method");
  const headers: Record<string, string> = {};
  let allowed: string | null = null;
  if (deps.mode === "shared" && policy.allow === "any") {
    allowed = "*";
  } else {
    headers.Vary = "Origin";
    const ok =
      deps.mode === "local" ? localOriginOf(origin) === origin : matchSiteUrl(origin, siteUrls(deps.db)) !== null;
    if (ok) allowed = origin;
    else deps.log.warn({ event: "cors.rejected", origin, procedure: url.pathname });
  }
  if (allowed) {
    headers["Access-Control-Allow-Origin"] = allowed;
    headers["Access-Control-Expose-Headers"] = "X-Request-Id";
    if (preflight) {
      headers["Access-Control-Allow-Methods"] = policy.methods;
      headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
      headers["Access-Control-Max-Age"] = "600";
    }
  }
  return { headers, preflight };
}
