// Screenshot files (ADR-011): DATA_DIR/screenshots/<threadId>.webp, served only to the project's users and
// to AI agents with a key.
import { lstat, rm } from "node:fs/promises";
import { join } from "node:path";
import { screenshotMaxBytes } from "@wild-thread/contract";
import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import * as t from "./db/schema";
import { writeFileAtomic } from "./local/files";
import { readRegularFile } from "./local/read";
import { logRequest } from "./request-log";
import type { Authenticate, Services } from "./rpc/context";
import { apiError, toApiError } from "./rpc/errors";

/** The value of thread.screenshot_path: relative to DATA_DIR. */
export const screenshotPath = (threadId: string) => `screenshots/${threadId}.webp`;

/** The "RIFF....WEBP" header; the declared MIME type is the client's word only. */
export function isWebp(bytes: Uint8Array): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  return bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
}

/** Callers hold the thread's screenshot lock, which keeps two uploads from sharing the temporary file. */
export async function saveScreenshot(dataDir: string, threadId: string, bytes: Uint8Array): Promise<void> {
  await writeFileAtomic(join(dataDir, screenshotPath(threadId)), bytes);
}

/** A missing file is fine; any other failure throws so that the thread is not deleted with its image left behind. */
export async function removeScreenshot(dataDir: string, threadId: string): Promise<void> {
  await rm(join(dataDir, screenshotPath(threadId)), { force: true });
}

/** O_NOFOLLOW guards the file only; a link in place of screenshots/ itself is refused here. */
function isRealFolder(path: string): Promise<boolean> {
  return lstat(path).then(
    (s) => s.isDirectory(),
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
}

const fileName = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.webp$/;

/**
 * The bytes of `<threadId>.webp`, or null when there is none to serve. The file name comes from the checked ID; the
 * column only says whether there is a screenshot. Only a regular file is served: in the local mode the folder is the
 * repository's, and a symbolic link there must not expose whatever it points to.
 */
export async function readScreenshot(db: Db, dataDir: string, file: string): Promise<Uint8Array | null> {
  const threadId = fileName.exec(file)?.[1];
  if (!threadId) return null;
  const row = db
    .select({ screenshotPath: t.thread.screenshotPath })
    .from(t.thread)
    .where(eq(t.thread.id, threadId))
    .get();
  if (!row?.screenshotPath || !(await isRealFolder(join(dataDir, "screenshots")))) return null;
  const image = await readRegularFile(join(dataDir, screenshotPath(threadId)), screenshotMaxBytes);
  if (image.ok) return image.value;
  // A file the server cannot read is its fault (500, logged with the cause); a missing or refused one is a 404.
  if (image.io) throw new Error(`screenshot ${threadId}: ${image.reason}`);
  return null;
}

/** GET /screenshots/<threadId>.webp. Failures answer in the API's error shape (02-01, section 8). */
export async function serveScreenshot(
  request: Request,
  file: string,
  services: Services,
  authenticate: Authenticate,
): Promise<Response> {
  const requestId = Bun.randomUUIDv7();
  const startedAt = performance.now();
  const procedure = new URL(request.url).pathname;
  const headers = new Headers({ "X-Request-Id": requestId });
  let userId: string | null = null;
  try {
    const found = await authenticate(request);
    if (!found) throw apiError("NOT_SIGNED_IN", "sign in first");
    userId = found.user.id;
    // The admin's first request of the day may be an <img>; its cookie gets the extended expiry like any other.
    for (const cookie of found.setCookies) headers.append("Set-Cookie", cookie);
    const image = await readScreenshot(services.db, services.config.dataDir, file);
    logRequest(services.log, { requestId, procedure, userId, status: image ? 200 : 404, startedAt });
    if (!image) return new Response("Not Found", { status: 404, headers });
    headers.set("Content-Type", "image/webp");
    headers.set("X-Content-Type-Options", "nosniff");
    // The image shows the reviewed page, so shared caches must not keep it.
    headers.set("Cache-Control", "private, no-cache");
    return new Response(image, { headers });
  } catch (thrown) {
    const error = toApiError(thrown, requestId);
    logRequest(services.log, { requestId, procedure, userId, status: error.status, startedAt, error });
    return Response.json(error.toJSON(), { status: error.status, headers });
  }
}
