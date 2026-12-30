// Keys for AI agents (02-01, section 7): issued and removed by the owner in the settings, accepted by /agent/* only.
import { randomBytes } from "node:crypto";
import type { AgentKey } from "@wild-thread/contract";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import { projectId } from "../rpc/threads";
import { sha256 } from "../sha256";

export type AgentCaller = { id: number; name: string };

/** The prefix lets secret scanners recognize a key; the rest is 32 random bytes in base64url. */
const bearerKey = /^Bearer +(wta_[A-Za-z0-9_-]{43})$/i;

/** How often last_used_at is written at most, so that reading comments does not write each time. */
const lastUsedStepMs = 60_000;

const toAgentKey = (row: typeof t.agentKey.$inferSelect): AgentKey => ({
  id: row.id,
  name: row.name,
  createdAt: row.createdAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

export function liveAgentKeys(db: Db): AgentKey[] {
  return db
    .select()
    .from(t.agentKey)
    .where(and(eq(t.agentKey.projectId, projectId), isNull(t.agentKey.revokedAt)))
    .orderBy(desc(t.agentKey.id))
    .all()
    .map(toAgentKey);
}

export function issueAgentKey(db: Db, name: string, at: Date): { agentKey: AgentKey; key: string } {
  const key = `wta_${randomBytes(32).toString("base64url")}`;
  const row = db
    .insert(t.agentKey)
    .values({ projectId, name, keyHash: sha256(key), createdAt: at })
    .returning()
    .get();
  return { agentKey: toAgentKey(row), key };
}

export function removeAgentKey(db: Db, id: number, at: Date): void {
  db.update(t.agentKey)
    .set({ revokedAt: at })
    .where(and(eq(t.agentKey.projectId, projectId), eq(t.agentKey.id, id), isNull(t.agentKey.revokedAt)))
    .run();
}

/** The agent an Authorization header belongs to, its use recorded; null for anything but a live key. */
export function agentOf(db: Db, authorization: string | null, at: Date): AgentCaller | null {
  const key = bearerKey.exec(authorization ?? "")?.[1];
  if (!key) return null;
  const row = db
    .select({ id: t.agentKey.id, name: t.agentKey.name, lastUsedAt: t.agentKey.lastUsedAt })
    .from(t.agentKey)
    .where(and(eq(t.agentKey.keyHash, sha256(key)), isNull(t.agentKey.revokedAt)))
    .get();
  if (!row) return null;
  if (!row.lastUsedAt || at.getTime() - row.lastUsedAt.getTime() >= lastUsedStepMs) {
    db.update(t.agentKey).set({ lastUsedAt: at }).where(eq(t.agentKey.id, row.id)).run();
  }
  return { id: row.id, name: row.name };
}

export const isLiveAgentKey = (db: Db, id: number): boolean =>
  db
    .select({ id: t.agentKey.id })
    .from(t.agentKey)
    .where(and(eq(t.agentKey.id, id), isNull(t.agentKey.revokedAt)))
    .get() !== undefined;
