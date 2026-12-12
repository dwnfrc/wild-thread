// Better Auth for the shared mode (ADR-005): email and password, cookie sessions for the admin, bearer tokens for
// the page side and the extension. The local mode has no sign-in and creates none of this (ADR-024).
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { bearer } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import type { Config } from "../config";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import type { Logger } from "../log";
import { RateLimiter } from "../rate-limit";

/**
 * Where the server puts the client address it worked out (client-ip.ts) before handing a request to Better Auth.
 * The server replaces whatever a client sent under this name, so Better Auth may read it as is.
 */
export const clientIpHeader = "x-wild-thread-client-ip";

/**
 * Cookies on localhost are shared by every port, so the library's default name would clash with any other Better
 * Auth app the person runs locally.
 */
export const cookiePrefix = "wild-thread";

/** Sessions, and so bearer tokens, last 7 days and are extended once a day while used (02-01, section 7). */
export const sessionSeconds = { expiresIn: 7 * 24 * 60 * 60, updateAge: 24 * 60 * 60 };

/**
 * Better Auth keeps its in-memory counts in one module-wide map; this keeps them per instance, so that each server
 * (and each test) counts on its own. Rules differ by path (window, max), hence one limiter per rule.
 */
function rateLimitStorage() {
  const limiters = new Map<string, RateLimiter>();
  return {
    async consume(key: string, rule: { window: number; max: number }) {
      const name = `${rule.max}/${rule.window}`;
      let limiter = limiters.get(name);
      if (!limiter) {
        limiter = new RateLimiter(rule.max, rule.window * 1000);
        limiters.set(name, limiter);
      }
      const now = Date.now();
      if (limiter.take(key, now)) return { allowed: true, retryAfter: null };
      // Seconds until a slot opens, which Better Auth sends as X-Retry-After.
      return { allowed: false, retryAfter: Math.ceil(limiter.waitMs(key, now) / 1000) };
    },
  };
}

export type AuthDeps = { db: Db; config: Config; secret: string; log: Logger };

export function createAuth({ db, config, secret, log }: AuthDeps) {
  return betterAuth({
    appName: "wild-thread",
    baseURL: config.publicOrigin,
    basePath: "/api/auth",
    secret,
    trustedOrigins: [config.publicOrigin],
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: { user: t.user, session: t.session, account: t.account, verification: t.verification },
    }),
    // Accounts are made by auth.join and auth.setup, never by the public sign-up (ADR-005).
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 8, maxPasswordLength: 128 },
    session: sessionSeconds,
    user: {
      additionalFields: {
        role: { type: "string", required: true, input: false },
        removedAt: { type: "date", required: false, input: false },
      },
    },
    plugins: [bearer()],
    rateLimit: {
      enabled: true,
      customRules: { "/sign-in/email": { window: 60, max: 10 } },
      customStorage: rateLimitStorage(),
    },
    advanced: {
      cookiePrefix,
      ipAddress: { ipAddressHeaders: [clientIpHeader] },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        const email = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : null;
        if (!email) return;
        const row = db.select({ removedAt: t.user.removedAt }).from(t.user).where(eq(t.user.email, email)).get();
        if (row?.removedAt) {
          throw new APIError("UNAUTHORIZED", { code: "ACCOUNT_REMOVED", message: "this account has been removed" });
        }
      }),
    },
    logger: {
      log: (level, message, ...args) => {
        // Only strings and errors: the library may pass request objects, which do not belong in a log line.
        const details = args.filter((arg) => typeof arg === "string");
        const error = args.find((arg) => arg instanceof Error);
        const fields = { event: "auth.log", message, ...(details.length > 0 ? { details } : {}), error };
        if (level === "error") log.error(fields);
        else if (level === "warn") log.warn(fields);
        else if (level === "debug") log.debug(fields);
        else log.info(fields);
      },
    },
    // Errors other than its own API errors are thrown to the server, which logs them through log.ts; the library
    // would print them raw to stderr, a failed query's bound values (a session token, an address) included.
    onAPIError: { throw: true },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
