// Who may call what: the permission matrix of 02-01, section 7. Every procedure declares its checks here, except
// site.check and the sign-up procedures (auth.lookupInvite, join, setup, exchangeCode, setupLocal), which do not look
// at who calls. The checks run before input validation (impl.ts), so a caller without access learns nothing from
// validation errors.
import { os } from "@orpc/server";
import type { Role } from "@wild-thread/contract";
import { rateLimitKeyOf } from "../client-ip";
import type { AuthUser, RpcContext } from "./context";
import { apiError } from "./errors";

const base = os.$context<RpcContext>();

function allow(...roles: Role[]) {
  return base.middleware(async ({ context, next }) => {
    const user = await context.caller.resolve();
    if (!user) throw apiError("NOT_SIGNED_IN", "sign in first");
    if (!roles.includes(user.role)) throw apiError("ROLE_REQUIRED", `requires the role ${roles.join(" or ")}`);
    return next({ context: { user } });
  });
}

export const anyRole = allow("owner", "member", "guest");
export const ownerOrMember = allow("owner", "member");
export const ownerOnly = allow("owner");

/** thread.create and thread.reply: 60 a minute per user, counted together. Use after a role check. */
export const commentRateLimit = os.$context<RpcContext & { user: AuthUser }>().middleware(async ({ context, next }) => {
  if (!context.limits.comments.take(context.user.id, context.now().getTime())) {
    throw apiError("RATE_LIMITED", "too many comments; wait a minute");
  }
  return next();
});

/**
 * Procedures of the shared mode only (ADR-024). A local server that is not set up answers NOT_SET_UP first, as it
 * does for everything but site.check and auth.setupLocal.
 */
export const sharedOnly = base.middleware(async ({ context, next }) => {
  if (context.config.mode === "local") {
    await context.caller.resolve();
    throw apiError("LOCAL_MODE", "not available on a local server");
  }
  return next();
});

export const localOnly = base.middleware(async ({ context, next }) => {
  if (context.config.mode !== "local") throw apiError("LOCAL_MODE", "only available on a local server");
  return next();
});

/**
 * auth.join and auth.setup answer with a new cookie session, so they take requests from the admin's own origin only:
 * a form on another site could otherwise sign the browser in as an account the attacker knows (login CSRF). Browsers
 * send an Origin with every such POST, so a missing one is refused too.
 */
export const adminOriginOnly = base.middleware(async ({ context, next }) => {
  if (context.origin !== context.config.publicOrigin) {
    throw apiError("ORIGIN_NOT_ALLOWED", "accounts are created from the server's own origin only");
  }
  return next();
});

/**
 * The admin's cookie session only: a token on some page, which its scripts can read, must not mint login codes or
 * agent keys, which outlive it. Use after a role check.
 */
export const cookieSessionOnly = base.middleware(async ({ context, next }) => {
  if (context.caller.via !== "cookie") throw apiError("NOT_SIGNED_IN", "sign in to the admin first");
  return next();
});

/** The sign-up procedures: 10 a minute per procedure and client address, the same limit as the sign-in. */
export function signUpRateLimit(procedure: string) {
  return base.middleware(async ({ context, next }) => {
    const key = `${procedure}|${rateLimitKeyOf(context.clientIp)}`;
    if (!context.limits.signUp.take(key, context.now().getTime())) {
      throw apiError("RATE_LIMITED", "too many attempts; wait a minute");
    }
    return next();
  });
}
