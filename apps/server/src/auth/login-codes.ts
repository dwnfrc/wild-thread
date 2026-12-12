// One-time codes that carry a sign-in to another origin (ADR-005, ADR-020): issued by auth.createLoginCode, put in
// the return URL's hash, and exchanged for a bearer token by auth.exchangeCode.
import { createHash, randomBytes } from "node:crypto";
import { matchSiteUrl } from "@wild-thread/contract";
import { and, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import type { Logger } from "../log";

/** A code lasts 60 seconds and works once (02-01, section 7). */
export const loginCodeTtlMs = 60_000;

const sweepIntervalMs = 60 * 60 * 1000;

/** Only the hash is stored, so that a copy of the database cannot be used to sign in. */
const hashOf = (code: string) => createHash("sha256").update(code).digest("hex");

/**
 * The origin to hand a code to, or null when `returnTo` may not receive one: a page under the site URLs ("*"
 * included; when to ask first is the screen's rule, ADR-020), or the redirect URL of an allowed extension
 * (https://<ID>.chromiumapp.org/, ADR-007).
 */
export function loginReturnOrigin(
  returnTo: string,
  siteUrls: readonly string[],
  extensionIds: readonly string[],
): string | null {
  if (!URL.canParse(returnTo)) return null;
  const url = new URL(returnTo);
  if (url.username !== "" || url.password !== "") return null;
  const extension = /^([a-p]{32})\.chromiumapp\.org$/.exec(url.hostname)?.[1];
  if (extension !== undefined) {
    return url.protocol === "https:" && url.port === "" && extensionIds.includes(extension) ? url.origin : null;
  }
  return matchSiteUrl(url.origin, siteUrls) ? url.origin : null;
}

/** `returnTo` with wild-thread-code=<code> added to its hash, after a #wild-thread=<thread> if one is there. */
export function withLoginCode(returnTo: string, code: string): string {
  const url = new URL(returnTo);
  const hash = url.hash.replace(/^#/, "");
  url.hash = hash === "" ? `wild-thread-code=${code}` : `${hash}&wild-thread-code=${code}`;
  return url.href;
}

export function issueLoginCode(db: Db, userId: string, returnOrigin: string, now: Date): string {
  const code = randomBytes(32).toString("base64url");
  db.insert(t.loginCode)
    .values({
      codeHash: hashOf(code),
      userId,
      returnOrigin,
      expiresAt: new Date(now.getTime() + loginCodeTtlMs),
      createdAt: now,
    })
    .run();
  return code;
}

/**
 * Marks the code used and returns whom it was for, or null when it is unknown, used or expired. One UPDATE does the
 * check and the marking, so two exchanges of the same code cannot both succeed.
 */
export function consumeLoginCode(db: Db, code: string, now: Date): string | null {
  const row = db
    .update(t.loginCode)
    .set({ usedAt: now })
    .where(and(eq(t.loginCode.codeHash, hashOf(code)), isNull(t.loginCode.usedAt), gt(t.loginCode.expiresAt, now)))
    .returning({ userId: t.loginCode.userId })
    .get();
  return row?.userId ?? null;
}

/** Deletes used and expired codes; returns how many. */
export function sweepLoginCodes(db: Db, now: Date): number {
  return db
    .delete(t.loginCode)
    .where(or(isNotNull(t.loginCode.usedAt), lte(t.loginCode.expiresAt, now)))
    .returning({ codeHash: t.loginCode.codeHash })
    .all().length;
}

/** Sweeps at start and every hour (02-01, section 6). Returns a function that stops the timer. */
export function startLoginCodeSweeper(db: Db, log: Logger, now: () => Date = () => new Date()): () => void {
  const sweep = () => {
    try {
      const removed = sweepLoginCodes(db, now());
      if (removed > 0) log.info({ event: "login_codes.swept", removed });
    } catch (error) {
      // The next sweep retries; failing here must not stop the server, which serves fine with old rows in the table.
      log.error({ event: "login_codes.sweep_failed", error });
    }
  };
  sweep();
  const timer = setInterval(sweep, sweepIntervalMs);
  return () => clearInterval(timer);
}
