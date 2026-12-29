import type { Role } from "@wild-thread/contract";
import type { Auth } from "../auth/better-auth";
import type { Config } from "../config";
import type { Db } from "../db/client";
import type { KeyedLock } from "../keyed-lock";
import type { LocalSync } from "../local/sync";
import type { Logger } from "../log";
import type { RateLimiter } from "../rate-limit";

export type AuthUser = { id: string; name: string; email: string; role: Role };

/** How the person was recognized: the admin's cookie session, a bearer token, or the local mode's owner (ADR-024). */
export type AuthVia = "cookie" | "bearer" | "local";

export type Authenticated = {
  user: AuthUser;
  via: AuthVia;
  /** Set-Cookie values to send back: Better Auth extends a cookie session once a day while it is used. */
  setCookies: string[];
};

/**
 * Resolves who sent a request from its credentials; null when it carries none that are valid. Throws an API error
 * when the credentials themselves are refused (a cookie from another origin, a removed account, a local server
 * that is not set up).
 */
export type Authenticate = (request: Request) => Promise<Authenticated | null>;

export type Services = {
  db: Db;
  config: Config;
  log: Logger;
  /** Better Auth; null in the local mode, which has no sign-in (ADR-024). */
  auth: Auth | null;
  /** The local mode's comment files (ADR-025); null in the shared mode. Every write there goes through it. */
  local: LocalSync | null;
  /** Current time; tests replace it. */
  now: () => Date;
  limits: {
    /** thread.create and thread.reply, counted together per user; an agent's replies, per key (02-01, section 7). */
    comments: RateLimiter;
    /** auth.join, setup, exchangeCode and lookupInvite, per procedure and client address, like the sign-in. */
    signUp: RateLimiter;
  };
  /** Keyed by thread ID: an upload and a delete of the same thread's screenshot never overlap. */
  screenshotLock: KeyedLock;
};

/**
 * Who sent a request, resolved on first use: inside a procedure's middleware, so that an authentication failure is
 * answered and logged like any other error, and never for procedures open to everyone.
 */
export class Caller {
  private pending?: Promise<AuthUser | null>;
  private settled: Authenticated | null = null;

  constructor(
    private readonly request: Request,
    private readonly authenticate: Authenticate,
    /** Where the Set-Cookie values of a refreshed session go; the handler adds them to the response. */
    private readonly responseCookies: string[],
  ) {}

  resolve(): Promise<AuthUser | null> {
    this.pending ??= this.authenticate(this.request).then((found) => {
      this.settled = found;
      if (found) this.responseCookies.push(...found.setCookies);
      return found?.user ?? null;
    });
    return this.pending;
  }

  /** The person once resolve() has settled; null before that or when nobody is signed in. */
  get user(): AuthUser | null {
    return this.settled?.user ?? null;
  }

  /** How the person was recognized, once resolve() has settled. */
  get via(): AuthVia | null {
    return this.settled?.via ?? null;
  }
}

export type RpcContext = Services & {
  requestId: string;
  caller: Caller;
  /** The client's address (client-ip.ts); null when the request did not come through a socket. */
  clientIp: string | null;
  /** Recorded with a new session, as Better Auth records it at sign-in. */
  userAgent: string | null;
  /** The request's Origin header. */
  origin: string | null;
  /** Set-Cookie values the handler adds to the response: a new session (join, setup) or a refreshed one. */
  responseCookies: string[];
};
