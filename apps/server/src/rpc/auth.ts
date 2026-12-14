// auth.* of 02-01, section 5: accounts, the admin's cookie session and sign-in codes for other origins (ADR-005),
// and the local mode's set-up (ADR-024). Sign-in and sign-out themselves are Better Auth's /api/auth.
import { and, asc, count, eq, isNull } from "drizzle-orm";
import { type Auth, clientIpHeader } from "../auth/better-auth";
import { consumeLoginCode, issueLoginCode, loginReturnOrigin, withLoginCode } from "../auth/login-codes";
import { localOwnerEmail, newUserId } from "../auth/users";
import type { Queryable } from "../db/client";
import * as t from "../db/schema";
import { adminOriginOnly, anyRole, cookieSessionOnly, localOnly, sharedOnly, signUpRateLimit } from "./access";
import type { AuthUser, RpcContext } from "./context";
import { apiError } from "./errors";
import { impl } from "./impl";
import { projectId } from "./threads";

function betterAuth(context: RpcContext): Auth {
  if (!context.auth) throw new Error("Better Auth is not set up on a shared server");
  return context.auth;
}

/** The headers Better Auth records with a new session: the client's address and User-Agent. */
function sessionHeaders(context: RpcContext): Headers {
  const headers = new Headers();
  if (context.clientIp) headers.set(clientIpHeader, context.clientIp);
  if (context.userAgent) headers.set("user-agent", context.userAgent);
  return headers;
}

/** Signs the new account in through Better Auth, so that the response carries its cookie session. */
async function signIn(context: RpcContext, email: string, password: string): Promise<void> {
  const { headers } = await betterAuth(context).api.signInEmail({
    body: { email, password },
    headers: sessionHeaders(context),
    returnHeaders: true,
  });
  context.responseCookies.push(...headers.getSetCookie());
}

const hasAccounts = (db: Queryable) => (db.select({ n: count() }).from(t.user).get()?.n ?? 0) > 0;

function liveInvite(db: Queryable, token: string) {
  return db
    .select({ role: t.inviteLink.role })
    .from(t.inviteLink)
    .where(and(eq(t.inviteLink.token, token), eq(t.inviteLink.projectId, projectId), isNull(t.inviteLink.revokedAt)))
    .get();
}

function projectRow(db: Queryable) {
  return db.select({ name: t.project.name }).from(t.project).where(eq(t.project.id, projectId)).get();
}

type NewAccount = { name: string; email: string; role: AuthUser["role"]; passwordHash: string | null; at: Date };

/** Inserts the user and, with a password, Better Auth's credential account, as Better Auth's sign-up would. */
function insertAccount(db: Queryable, account: NewAccount): AuthUser {
  const id = newUserId();
  const { name, email, role, at } = account;
  db.insert(t.user).values({ id, name, email, role, createdAt: at, updatedAt: at }).run();
  if (account.passwordHash !== null) {
    db.insert(t.account)
      .values({
        id: newUserId(),
        userId: id,
        accountId: id,
        providerId: "credential",
        password: account.passwordHash,
        createdAt: at,
        updatedAt: at,
      })
      .run();
  }
  return { id, name, email, role };
}

/** The one project row; mode is fixed here, when the server is set up (ADR-024). The local mode's is local/sync.ts. */
function saveSharedProject(db: Queryable, name: string, at: Date): void {
  db.insert(t.project)
    .values({ id: projectId, name, mode: "shared", createdAt: at, updatedAt: at })
    .onConflictDoUpdate({ target: t.project.id, set: { name, mode: "shared", updatedAt: at } })
    .run();
}

export const auth = {
  lookupInvite: impl.auth.lookupInvite
    .use(sharedOnly)
    .use(signUpRateLimit("auth.lookupInvite"))
    .handler(({ input, context: { db } }) => {
      const invite = liveInvite(db, input.token);
      const project = projectRow(db);
      if (!invite || !project) throw apiError("INVITE_REVOKED", "this invite link is no longer valid");
      return { projectName: project.name, role: invite.role };
    }),

  join: impl.auth.join
    .use(sharedOnly)
    .use(adminOriginOnly)
    .use(signUpRateLimit("auth.join"))
    .handler(async ({ input, context }) => {
      const passwordHash = await (await betterAuth(context).$context).password.hash(input.password);
      const at = context.now();
      // One transaction: the invite cannot be reissued, nor the address taken, between the checks and the insert.
      const user = context.db.transaction((tx) => {
        const invite = liveInvite(tx, input.token);
        if (!invite) throw apiError("INVITE_REVOKED", "this invite link is no longer valid");
        const taken = tx.select({ id: t.user.id }).from(t.user).where(eq(t.user.email, input.email)).get();
        // A removed member keeps their row (ADR-005), so their address stays taken.
        if (taken) throw apiError("EMAIL_TAKEN", "this email address is already used");
        return insertAccount(tx, { ...input, role: invite.role, passwordHash, at });
      });
      await signIn(context, input.email, input.password);
      return { user };
    }),

  setup: impl.auth.setup
    .use(sharedOnly)
    .use(adminOriginOnly)
    .use(signUpRateLimit("auth.setup"))
    .handler(async ({ input, context }) => {
      const passwordHash = await (await betterAuth(context).$context).password.hash(input.password);
      const at = context.now();
      const user = context.db.transaction((tx) => {
        if (hasAccounts(tx)) throw apiError("ALREADY_SET_UP", "this server is already set up");
        saveSharedProject(tx, input.projectName, at);
        return insertAccount(tx, { ...input, role: "owner", passwordHash, at });
      });
      await signIn(context, input.email, input.password);
      return { user };
    }),

  me: impl.auth.me.use(anyRole).handler(({ context: { user } }) => ({ user })),

  createLoginCode: impl.auth.createLoginCode
    .use(sharedOnly)
    .use(anyRole)
    .use(cookieSessionOnly)
    .handler(({ input, context: { db, config, user, now } }) => {
      const siteUrls = db
        .select({ url: t.projectUrl.url })
        .from(t.projectUrl)
        .orderBy(asc(t.projectUrl.id))
        .all()
        .map((row) => row.url);
      const target = loginReturnOrigin(input.returnTo, siteUrls, config.extensionIds);
      if (!target) throw apiError("ORIGIN_NOT_ALLOWED", "the return URL is not under the site URLs");
      // ADR-020: a page that matches only through "*" gets a code once the person has seen where it goes.
      if (target.wildcard && input.confirmed !== true) {
        throw apiError("ORIGIN_NOT_ALLOWED", "a return URL matched by * needs confirmed: true");
      }
      const code = issueLoginCode(db, user.id, target.origin, now());
      return { redirectTo: withLoginCode(input.returnTo, code) };
    }),

  exchangeCode: impl.auth.exchangeCode
    .use(sharedOnly)
    .use(signUpRateLimit("auth.exchangeCode"))
    .handler(async ({ input, context }) => {
      const userId = consumeLoginCode(context.db, input.code, context.now(), context.origin);
      if (!userId) throw apiError("CODE_EXPIRED", "the login code is expired or used");
      const row = context.db
        .select({
          id: t.user.id,
          name: t.user.name,
          email: t.user.email,
          role: t.user.role,
          removedAt: t.user.removedAt,
        })
        .from(t.user)
        .where(eq(t.user.id, userId))
        .get();
      // Removing a member deletes their codes; this covers a code issued while the removal was under way.
      if (!row || row.removedAt) throw apiError("ACCOUNT_REMOVED", "this account has been removed");
      const internal = (await betterAuth(context).$context).internalAdapter;
      const session = await internal.createSession(row.id, false, {
        ipAddress: context.clientIp ?? "",
        userAgent: context.userAgent ?? "",
      });
      const { removedAt: _, ...user } = row;
      return { token: session.token, expiresAt: session.expiresAt.toISOString(), user };
    }),

  /**
   * The project name comes from the repository's project.json when there is one; otherwise projectName is needed and
   * goes into a new project.json. Every comment file is brought in before the owner is made (ADR-025).
   */
  setupLocal: impl.auth.setupLocal.use(localOnly).handler(async ({ input, context: { local, now } }) => {
    if (!local) throw new Error("a local server runs without its comment files");
    const at = now();
    const user = await local.setUp(input.projectName, at, (tx) => {
      if (hasAccounts(tx)) throw apiError("ALREADY_SET_UP", "this server is already set up");
      return insertAccount(tx, { name: input.name, email: localOwnerEmail, role: "owner", passwordHash: null, at });
    });
    return { user };
  }),
};
