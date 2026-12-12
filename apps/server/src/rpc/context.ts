import type { Role } from "@wild-thread/contract";
import type { Config } from "../config";
import type { Db } from "../db/client";
import type { KeyedLock } from "../keyed-lock";
import type { Logger } from "../log";
import type { RateLimiter } from "../rate-limit";

export type AuthUser = { id: string; name: string; email: string; role: Role };

/** Resolves who sent a request from its credentials; null when it carries none that are valid. */
export type Authenticate = (request: Request) => Promise<AuthUser | null>;

export type Services = {
  db: Db;
  config: Config;
  log: Logger;
  /** Current time; tests replace it. */
  now: () => Date;
  limits: {
    /** thread.create and thread.reply, counted together per user (02-01, section 7). */
    comments: RateLimiter;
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
  private settled: AuthUser | null = null;

  constructor(
    private readonly request: Request,
    private readonly authenticate: Authenticate,
  ) {}

  resolve(): Promise<AuthUser | null> {
    this.pending ??= this.authenticate(this.request).then((user) => {
      this.settled = user;
      return user;
    });
    return this.pending;
  }

  /** The person once resolve() has settled; null before that or when nobody is signed in. */
  get user(): AuthUser | null {
    return this.settled;
  }
}

export type RpcContext = Services & { requestId: string; caller: Caller };
