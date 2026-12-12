// Who sent a request (02-01, section 7). The shared mode reads Better Auth's cookie session (the admin) or a bearer
// token (the page side, the extension); the local mode treats every request that passed its checks as the owner.
import { Role } from "@wild-thread/contract";
import { getSessionCookie } from "better-auth/cookies";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Config } from "../config";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import type { Authenticate, Authenticated, AuthUser, AuthVia } from "../rpc/context";
import { apiError } from "../rpc/errors";
import { type Auth, cookiePrefix } from "./better-auth";

async function fromSession(auth: Auth, headers: Headers, via: AuthVia): Promise<Authenticated | null> {
  const { headers: out, response } = await auth.api.getSession({ headers, returnHeaders: true });
  if (!response) return null;
  const { id, name, email, role, removedAt } = response.user;
  // Removing a member deletes their sessions; this covers a sign-in that raced with the removal.
  if (removedAt) throw apiError("ACCOUNT_REMOVED", "this account has been removed");
  return {
    user: { id, name, email, role: Role.parse(role) },
    via,
    // A bearer client has no cookie jar; only the admin's cookie gets the extended expiry back.
    setCookies: via === "cookie" ? out.getSetCookie() : [],
  };
}

/**
 * A request with an Authorization header is judged by it alone, its cookies ignored. A cookie session is accepted
 * only from the admin's own origin: same-site pages (any port of localhost, for one) would otherwise send the
 * cookie along. GET and HEAD without an Origin pass, since the admin's <img> of a screenshot sends none and reading
 * changes nothing.
 */
export function sharedAuthenticate(auth: Auth, config: Pick<Config, "publicOrigin">): Authenticate {
  return async (request) => {
    const authorization = request.headers.get("authorization");
    if (authorization !== null) return fromSession(auth, new Headers({ authorization }), "bearer");
    if (getSessionCookie(request.headers, { cookiePrefix }) === null) return null;
    const origin = request.headers.get("origin");
    const reading = request.method === "GET" || request.method === "HEAD";
    if (origin === null ? !reading : origin !== config.publicOrigin) {
      throw apiError("ORIGIN_NOT_ALLOWED", "a cookie session is accepted from the server's own origin only");
    }
    return fromSession(auth, new Headers({ cookie: request.headers.get("cookie") ?? "" }), "cookie");
  };
}

/** The local mode's one account, made by auth.setupLocal (ADR-024); null before that. */
function findLocalOwner(db: Db): AuthUser | null {
  return (
    db
      .select({ id: t.user.id, name: t.user.name, email: t.user.email, role: t.user.role })
      .from(t.user)
      .where(and(eq(t.user.role, "owner"), isNull(t.user.removedAt)))
      .orderBy(asc(t.user.createdAt))
      .get() ?? null
  );
}

/** Every request that passed the local checks (local-guard.ts) acts as the owner; before set-up, none does. */
export function localAuthenticate(db: Db): Authenticate {
  return async () => {
    const owner = findLocalOwner(db);
    if (!owner) throw apiError("NOT_SET_UP", "this server is not set up yet (auth.setupLocal)");
    return { user: owner, via: "local", setCookies: [] };
  };
}
