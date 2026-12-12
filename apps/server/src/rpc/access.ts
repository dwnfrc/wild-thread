// Who may call what: the permission matrix of 02-01, section 7. Every procedure but site.check declares one of these.
// They run before input validation (router.ts), so a caller without access learns nothing from validation errors.
import { os } from "@orpc/server";
import type { Role } from "@wild-thread/contract";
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
