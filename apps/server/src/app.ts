import { stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { isErrorReason } from "@wild-thread/contract";
import type { Fonts } from "@wild-thread/tokens/fonts";
import { Elysia } from "elysia";
import { createAgentHandler } from "./agent/handler";
import { localAuthenticate, sharedAuthenticate } from "./auth/authenticate";
import { type Auth, clientIpHeader, createAuth } from "./auth/better-auth";
import { clientAddress, trustedProxyList } from "./client-ip";
import type { Config } from "./config";
import { corsFor } from "./cors";
import type { Db } from "./db/client";
import { fontHandler } from "./fonts";
import { KeyedLock } from "./keyed-lock";
import type { LocalSync } from "./local/sync";
import { localRejection } from "./local-guard";
import type { Logger } from "./log";
import { RateLimiter } from "./rate-limit";
import { logRequest } from "./request-log";
import type { Authenticate, Services } from "./rpc/context";
import { type ApiError, apiError, toApiError } from "./rpc/errors";
import { createRpcHandler } from "./rpc/handler";
import { serveScreenshot } from "./screenshots";

export type AppDeps = {
  db: Db;
  log: Logger;
  config: Config;
  /** Better Auth's signing key in the shared mode (secret.ts); null in the local mode, which has no sign-in. */
  secret: string | null;
  /** The local mode's comment files (ADR-025); null in the shared mode. Its scan is started by the caller. */
  local: LocalSync | null;
  /** The admin's build (apps/admin/dist): index.html and assets/. */
  adminDir: string;
  /** The page-side script's build (packages/overlay/dist/overlay.js), served at /overlay.js (ADR-008). */
  overlayFile: string;
  /** Replaces how requests are authenticated; tests use it to make authentication fail on purpose. */
  authenticate?: Authenticate;
  /** Current time; tests replace it. */
  now?: () => Date;
  /** Builds the font list (fonts.ts); tests make it fail. */
  buildFonts?: () => Fonts;
};

/** The admin's screens (02-01, section 4); the SPA picks the screen, the server only hands out its entry. */
const adminRoutes = ["/", "/login", "/setup", "/comments", "/settings", "/invite/:token"];

/** Keeps other sites from framing the admin and getting clicks on it, which matters most without sign-in (02-01, section 7). */
const adminHtmlHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  // Not kept anywhere: after signing out, the browser's Back would otherwise show the screens again (02-01, section 7).
  "Cache-Control": "no-store",
};

const notFound = () => new Response("Not Found", { status: 404 });

/**
 * The Better Auth endpoints the admin uses (02-01, section 5). The library serves many more (sign-up, update-user,
 * change-email, ...); those would let people make accounts or rename themselves past the contract's checks, so they
 * stay closed (ADR-005).
 */
const authEndpoints = new Set(["POST /api/auth/sign-in/email", "POST /api/auth/sign-out"]);

/** The error of a Better Auth response for the request log: rate limits, and our own reasons (ACCOUNT_REMOVED). */
async function authErrorOf(response: Response, requestId: string): Promise<ApiError | undefined> {
  if (response.status === 429) return toApiError(apiError("RATE_LIMITED", "too many sign-in attempts"), requestId);
  if (response.status < 400) return undefined;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  const code = typeof body === "object" && body !== null && "code" in body ? body.code : null;
  return typeof code === "string" && isErrorReason(code) ? toApiError(apiError(code, code), requestId) : undefined;
}

async function adminFile(adminDir: string, relative: string, headers: Record<string, string>): Promise<Response> {
  const root = resolve(adminDir);
  const path = resolve(root, relative);
  if (!path.startsWith(root + sep)) return notFound();
  const isFile = await stat(path).then(
    (found) => found.isFile(),
    (error: NodeJS.ErrnoException) => {
      // A missing file is a 404; anything else (permissions, I/O) is the server's fault and answers 500.
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
      throw error;
    },
  );
  return isFile ? new Response(Bun.file(path), { headers }) : notFound();
}

export function createApp({
  db,
  log,
  config,
  secret,
  local,
  adminDir,
  overlayFile,
  authenticate,
  now = () => new Date(),
  buildFonts,
}: AppDeps) {
  let auth: Auth | null = null;
  if (config.mode === "shared") {
    if (!secret) throw new Error("the shared mode needs Better Auth's secret");
    auth = createAuth({ db, config, secret, log });
  } else if (!local) {
    throw new Error("the local mode needs its comment files (LocalSync)");
  }
  const services: Services = {
    db,
    log,
    config,
    auth,
    local: config.mode === "local" ? local : null,
    now,
    limits: { comments: new RateLimiter(60, 60_000), signUp: new RateLimiter(10, 60_000) },
    screenshotLock: new KeyedLock(),
  };
  const authenticated: Authenticate = authenticate ?? (auth ? sharedAuthenticate(auth, config) : localAuthenticate(db));
  const rpc = createRpcHandler(services, authenticated);
  const agent = createAgentHandler(services, authenticated);
  const fontFile = fontHandler(log, config.mode, buildFonts);
  const trusted = trustedProxyList(config.trustedProxies);
  const clientIpOf = (request: Request, server: { requestIP(request: Request): { address: string } | null } | null) =>
    clientAddress(server?.requestIP(request)?.address ?? null, request.headers.get("x-forwarded-for"), trusted);

  /** A request the local checks refuse, answered in the API's error shape (wrapped in `json` on /rpc, as oRPC does). */
  const refuseLocal = (request: Request, why: string) => {
    const requestId = Bun.randomUUIDv7();
    const procedure = new URL(request.url).pathname;
    const error = toApiError(apiError("LOCAL_ONLY", why), requestId);
    logRequest(log, { requestId, procedure, userId: null, status: error.status, startedAt: performance.now(), error });
    const body = procedure.startsWith("/rpc/") ? { json: error.toJSON() } : error.toJSON();
    const headers = {
      "X-Request-Id": requestId,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    };
    return Response.json(body, { status: error.status, headers });
  };

  const app = new Elysia()
    // onRequest runs for every path, routed or not, and Elysia merges set.headers into whatever answers, errors
    // included, so the CORS headers reach the static font routes and failures alike.
    .onRequest(({ request, set }) => {
      if (config.mode === "local") {
        const why = localRejection(request, config);
        if (why) return refuseLocal(request, why);
      }
      const cors = corsFor(request, { db, log, publicOrigin: config.publicOrigin, mode: config.mode });
      if (!cors) return;
      if (cors.preflight) return new Response(null, { status: 204, headers: cors.headers });
      Object.assign(set.headers, cors.headers);
    })
    .get("/healthz", ({ set }) => {
      try {
        // Reads a table, so that the check takes a read transaction on the database (locks, WAL); "select 1" alone never does.
        db.$client.query("select 1 from project limit 1").get();
        return { ok: true };
      } catch (error) {
        log.error({ event: "healthz.failed", procedure: "/healthz", status: 503, error });
        set.status = 503;
        return { ok: false };
      }
    })
    // POST only: no procedure changes state through GET (02-01, section 7). The body is left to oRPC.
    .post("/rpc/*", ({ request, server }) => rpc(request, clientIpOf(request, server)), { parse: "none" })
    // Pages load it with a plain <script>, so it needs no CORS. Its URL never changes between releases, so browsers
    // ask again each time instead of keeping an old copy.
    .get("/overlay.js", async () => {
      const file = Bun.file(overlayFile);
      if (!(await file.exists())) return notFound();
      return new Response(file, {
        headers: {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
          "X-Content-Type-Options": "nosniff",
        },
      });
    })
    .get("/screenshots/:file", ({ request, params }) => serveScreenshot(request, params.file, services, authenticated))
    // The body is read as it is, whatever type curl gives it.
    .all("/agent/*", ({ request }) => agent(request), { parse: "none" })
    .get("/assets/fonts/:file", ({ request, params }) => fontFile(request, params.file))
    .get("/assets/*", ({ params }) =>
      adminFile(join(adminDir, "assets"), params["*"], {
        // Vite names the files after their content, so a name never changes meaning.
        "Cache-Control": "public, max-age=31536000, immutable",
      }),
    );

  for (const path of adminRoutes) app.get(path, () => adminFile(adminDir, "index.html", adminHtmlHeaders));

  if (auth) {
    const handler = auth.handler;
    app.all(
      "/api/auth/*",
      async ({ request, server }) => {
        const requestId = Bun.randomUUIDv7();
        const startedAt = performance.now();
        const procedure = new URL(request.url).pathname;
        const answer = (error: ApiError) => {
          logRequest(log, { requestId, procedure, userId: null, status: error.status, startedAt, error });
          return Response.json(error.toJSON(), { status: error.status, headers: { "X-Request-Id": requestId } });
        };
        if (!authEndpoints.has(`${request.method} ${procedure}`)) {
          logRequest(log, { requestId, procedure, userId: null, status: 404, startedAt });
          return new Response("Not Found", { status: 404, headers: { "X-Request-Id": requestId } });
        }
        // Both endpoints belong to the admin's own pages; a form on another site must not sign anyone in or out.
        if (request.headers.get("origin") !== config.publicOrigin) {
          return answer(
            toApiError(apiError("ORIGIN_NOT_ALLOWED", "sign-in is for the server's own origin only"), requestId),
          );
        }
        const headers = new Headers(request.headers);
        headers.delete(clientIpHeader);
        const ip = clientIpOf(request, server);
        if (ip) headers.set(clientIpHeader, ip);
        let response: Response;
        try {
          response = await handler(new Request(request, { headers }));
        } catch (thrown) {
          return answer(toApiError(thrown, requestId));
        }
        const error = await authErrorOf(response, requestId);
        logRequest(log, { requestId, procedure, userId: null, status: response.status, startedAt, error });
        response.headers.set("X-Request-Id", requestId);
        return response;
      },
      { parse: "none" },
    );
  }
  return app;
}
