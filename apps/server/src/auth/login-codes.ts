// One-time codes that carry a sign-in to another origin (ADR-005, ADR-020): issued by auth.createLoginCode, put in
// the return URL's hash, and exchanged for a bearer token by auth.exchangeCode.
import { createHash, randomBytes } from "node:crypto";
import { matchSiteUrl } from "@wild-thread/contract";
import { extensionOfReturnHost } from "@wild-thread/contract/extension-id";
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
 * The origin to hand a code to, or null when `returnTo` may not receive one: a page under the site URLs, or the
 * redirect URL of an allowed extension (https://<ID>.chromiumapp.org/, ADR-007). `wildcard` when the page matched
 * only through "*", which needs the person's confirmation first (ADR-020).
 */
export function loginReturnOrigin(
  returnTo: string,
  siteUrls: readonly string[],
  extensionIds: readonly string[],
): { origin: string; wildcard: boolean } | null {
  if (!URL.canParse(returnTo)) return null;
  const url = new URL(returnTo);
  if (url.username !== "" || url.password !== "") return null;
  const extension = extensionOfReturnHost(url.hostname);
  if (extension !== null) {
    const allowed = url.protocol === "https:" && url.port === "" && extensionIds.includes(extension);
    return allowed ? { origin: url.origin, wildcard: false } : null;
  }
  const match = matchSiteUrl(url.origin, siteUrls);
  return match ? { origin: url.origin, wildcard: match === "wildcard" } : null;
}

/**
 * The code's return origin that an exchange from `requestOrigin` may use: the page's own origin, or for an extension
 * (whose service worker calls from chrome-extension://<ID>) its redirect URL's. Null when there is no Origin.
 */
export function returnOriginFor(requestOrigin: string | null): string | null {
  if (!requestOrigin) return null;
  const extension = /^chrome-extension:\/\/([a-p]{32})$/.exec(requestOrigin)?.[1];
  return extension ? `https://${extension}.chromiumapp.org` : requestOrigin;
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
 * Marks the code used and returns whom it was for, or null when it is unknown, used, expired, or exchanged from
 * another origin than it was handed to (a code copied from a page's URL works on no other site's page, and stays
 * usable for the page; tools outside a browser can set any Origin, which the 60 seconds and single use limit). One UPDATE does the check and the marking, so two exchanges of the same code cannot both succeed.
 */
export function consumeLoginCode(db: Db, code: string, now: Date, requestOrigin: string | null): string | null {
  const returnOrigin = returnOriginFor(requestOrigin);
  if (!returnOrigin) return null;
  const row = db
    .update(t.loginCode)
    .set({ usedAt: now })
    .where(
      and(
        eq(t.loginCode.codeHash, hashOf(code)),
        eq(t.loginCode.returnOrigin, returnOrigin),
        isNull(t.loginCode.usedAt),
        gt(t.loginCode.expiresAt, now),
      ),
    )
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
