import { randomBytes } from "node:crypto";
import { type InviteRole, localOriginOf, normalizeSiteUrl } from "@wild-thread/contract";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { issueAgentKey, liveAgentKeys, removeAgentKey } from "../agent/keys";
import type { Config } from "../config";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import { cookieSessionOnly, ownerOnly, sharedOnly } from "./access";
import { apiError } from "./errors";
import { impl } from "./impl";
import { projectId } from "./threads";

const inviteRoles: InviteRole[] = ["member", "guest"];

const inviteUrl = (config: Config, token: string) => `${config.publicOrigin}/invite/${token}`;

const newInviteToken = () => randomBytes(32).toString("base64url");

/**
 * The live link of each role, creating one where a role has none, so that the settings always show both links
 * (design-spec 6.4) whoever created the project.
 */
function liveInvites(db: Db, now: Date): { role: InviteRole; token: string }[] {
  return db.transaction((tx) =>
    inviteRoles.map((role) => {
      const live = tx
        .select({ token: t.inviteLink.token })
        .from(t.inviteLink)
        .where(and(eq(t.inviteLink.projectId, projectId), eq(t.inviteLink.role, role), isNull(t.inviteLink.revokedAt)))
        .orderBy(desc(t.inviteLink.id))
        .get();
      if (live) return { role, token: live.token };
      const token = newInviteToken();
      tx.insert(t.inviteLink).values({ projectId, role, token, createdAt: now }).run();
      return { role, token };
    }),
  );
}

export const project = {
  /** The local mode has no invites, no agent keys and no members besides its owner (ADR-024). */
  get: impl.project.get.use(ownerOnly).handler(({ context: { db, config, now } }) => {
    const local = config.mode === "local";
    const row = db.select({ name: t.project.name }).from(t.project).where(eq(t.project.id, projectId)).get();
    if (!row) throw new Error("project.get: the project row is missing");
    const urls = db
      .select({ id: t.projectUrl.id, url: t.projectUrl.url })
      .from(t.projectUrl)
      .where(eq(t.projectUrl.projectId, projectId))
      .orderBy(asc(t.projectUrl.id))
      .all();
    const members = db
      .select({ id: t.user.id, name: t.user.name, email: t.user.email, role: t.user.role })
      .from(t.user)
      .where(local ? and(isNull(t.user.removedAt), eq(t.user.role, "owner")) : isNull(t.user.removedAt))
      .orderBy(asc(t.user.createdAt), asc(t.user.id))
      .all();
    const invites = local
      ? []
      : liveInvites(db, now()).map(({ role, token }) => ({ role, url: inviteUrl(config, token) }));
    return { name: row.name, urls, invites, members, agentKeys: local ? [] : liveAgentKeys(db) };
  }),

  /** The local mode writes project.json first (ADR-025). */
  rename: impl.project.rename.use(ownerOnly).handler(async ({ input, context: { db, local, now } }) => {
    if (local) await local.rename(input.name, now());
    else db.update(t.project).set({ name: input.name, updatedAt: now() }).where(eq(t.project.id, projectId)).run();
    return { name: input.name };
  }),

  /** The local mode registers origins of this PC only; the list is for opening pages, not for trust (ADR-024). */
  addUrl: impl.project.addUrl.use(ownerOnly).handler(({ input, context: { db, config, now } }) => {
    const url = normalizeSiteUrl(input.url);
    if (!url) throw apiError("INVALID_URL", "not an http(s) URL with * only in the first label of the hostname");
    if (config.mode === "local" && localOriginOf(url) !== url) {
      throw apiError("INVALID_URL", "a local server registers origins of this PC only");
    }
    return db.transaction((tx) => {
      const taken = tx
        .select({ id: t.projectUrl.id })
        .from(t.projectUrl)
        .where(and(eq(t.projectUrl.projectId, projectId), eq(t.projectUrl.url, url)))
        .get();
      if (taken) throw apiError("DUPLICATE_URL", `${url} is already registered`);
      const row = tx
        .insert(t.projectUrl)
        .values({ projectId, url, createdAt: now() })
        .returning({ id: t.projectUrl.id, url: t.projectUrl.url })
        .get();
      return row;
    });
  }),

  removeUrl: impl.project.removeUrl.use(ownerOnly).handler(({ input, context: { db } }) => {
    db.delete(t.projectUrl)
      .where(and(eq(t.projectUrl.projectId, projectId), eq(t.projectUrl.id, input.id)))
      .run();
    return { ok: true as const };
  }),

  reissueInvite: impl.project.reissueInvite
    .use(sharedOnly)
    .use(ownerOnly)
    .handler(({ input, context: { db, config, now } }) => {
      const at = now();
      const token = newInviteToken();
      db.transaction((tx) => {
        tx.update(t.inviteLink)
          .set({ revokedAt: at })
          .where(
            and(
              eq(t.inviteLink.projectId, projectId),
              eq(t.inviteLink.role, input.role),
              isNull(t.inviteLink.revokedAt),
            ),
          )
          .run();
        tx.insert(t.inviteLink).values({ projectId, role: input.role, token, createdAt: at }).run();
      });
      return { role: input.role, url: inviteUrl(config, token) };
    }),

  /**
   * Marks the person removed and ends their sessions and pending login codes; their comments stay
   * (design-spec 2.1). Removing someone already removed, or unknown, changes nothing.
   */
  removeMember: impl.project.removeMember
    .use(sharedOnly)
    .use(ownerOnly)
    .handler(({ input, context: { db, now } }) => {
      db.transaction((tx) => {
        const target = tx
          .select({ role: t.user.role, removedAt: t.user.removedAt })
          .from(t.user)
          .where(eq(t.user.id, input.userId))
          .get();
        if (!target) return;
        if (target.role === "owner") throw apiError("CANNOT_REMOVE_OWNER", "the owner cannot be removed");
        if (!target.removedAt) {
          const at = now();
          tx.update(t.user).set({ removedAt: at, updatedAt: at }).where(eq(t.user.id, input.userId)).run();
        }
        tx.delete(t.session).where(eq(t.session.userId, input.userId)).run();
        tx.delete(t.loginCode).where(eq(t.loginCode.userId, input.userId)).run();
      });
      return { ok: true as const };
    }),

  issueAgentKey: impl.project.issueAgentKey
    .use(sharedOnly)
    .use(ownerOnly)
    .use(cookieSessionOnly)
    .handler(({ input, context: { db, now } }) => issueAgentKey(db, input.name, now())),

  /** Removing a key already removed, or unknown, changes nothing. */
  removeAgentKey: impl.project.removeAgentKey
    .use(sharedOnly)
    .use(ownerOnly)
    .use(cookieSessionOnly)
    .handler(({ input, context: { db, now } }) => {
      removeAgentKey(db, input.id, now());
      return { ok: true as const };
    }),
};
