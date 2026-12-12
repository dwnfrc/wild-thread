import { Elysia } from "elysia";
import type { Config } from "./config";
import { corsFor } from "./cors";
import type { Db } from "./db/client";
import { KeyedLock } from "./keyed-lock";
import type { Logger } from "./log";
import { RateLimiter } from "./rate-limit";
import type { Authenticate, Services } from "./rpc/context";
import { createRpcHandler } from "./rpc/handler";
import { serveScreenshot } from "./screenshots";

export type AppDeps = {
  db: Db;
  log: Logger;
  config: Config;
  authenticate: Authenticate;
  /** Current time; tests replace it. */
  now?: () => Date;
};

export function createApp({ db, log, config, authenticate, now = () => new Date() }: AppDeps) {
  const services: Services = {
    db,
    log,
    config,
    now,
    limits: { comments: new RateLimiter(60, 60_000) },
    screenshotLock: new KeyedLock(),
  };
  const rpc = createRpcHandler(services, authenticate);

  return (
    new Elysia()
      // onRequest runs for every path, routed or not, and Elysia merges set.headers into whatever answers, errors
      // included, so the CORS headers reach the static font routes and failures alike.
      .onRequest(({ request, set }) => {
        const cors = corsFor(request, { db, log, publicOrigin: config.publicOrigin });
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
      .post("/rpc/*", ({ request }) => rpc(request), { parse: "none" })
      .get("/screenshots/:file", ({ request, params }) => serveScreenshot(request, params.file, services, authenticate))
  );
}
