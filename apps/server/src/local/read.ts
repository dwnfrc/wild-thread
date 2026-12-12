// Reading the local mode's files under the import rules (02-01, section 6, "取り込みの決まり"): regular files only,
// never through a symbolic link, within the size limits, and of a format this server knows.
import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { isLocalTempName, localFileFormat, localFileId } from "@wild-thread/contract";
import type { z } from "zod";

/** What tells a file changed between two scans (ADR-025). */
export type Stamp = { mtimeMs: number; size: number };

export const sameStamp = (a: Stamp | undefined, b: Stamp) =>
  a !== undefined && a.mtimeMs === b.mtimeMs && a.size === b.size;

/**
 * A failed read says why. `io` marks a failure of the file system itself (permissions, I/O), as opposed to a file
 * that is missing or that the rules refuse.
 */
export type Read<T> = { ok: true; value: T } | { ok: false; reason: string; missing?: true; io?: true };

const errnoOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? String(error);

/**
 * Reads a regular file of at most `maxBytes`. O_NOFOLLOW refuses a symbolic link even if one replaced the file after
 * it was listed, and O_NONBLOCK keeps a FIFO put in its place from blocking the open; fstat then rejects both.
 */
export async function readRegularFile(path: string, maxBytes: number): Promise<Read<Uint8Array>> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = errnoOf(error);
    if (code === "ENOENT") return { ok: false, reason: "not there", missing: true };
    if (code === "ELOOP") return { ok: false, reason: "a symbolic link" };
    return { ok: false, reason: `cannot open (${code})`, io: true };
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return { ok: false, reason: "not a regular file" };
    if (stat.size > maxBytes) return { ok: false, reason: `larger than ${maxBytes} bytes` };
    // One byte over the limit tells a file that grew after the stat from one that is exactly at it.
    const buffer = new Uint8Array(maxBytes + 1);
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
      if (length > maxBytes) return { ok: false, reason: `larger than ${maxBytes} bytes` };
    }
    return { ok: true, value: buffer.subarray(0, length) };
  } catch (error) {
    return { ok: false, reason: `cannot read (${errnoOf(error)})`, io: true };
  } finally {
    await handle.close();
  }
}

/**
 * Parses one of the JSON files. A file of another `format` is named as such, so that the log tells people to align
 * their wild-thread versions (docs/05_operation-runbook.md). `id`, when given, is the name the file must carry.
 */
export function parseLocalJson<S extends z.ZodType>(bytes: Uint8Array, schema: S, id?: string): Read<z.output<S>> {
  let json: unknown;
  try {
    // fatal: a file that is not UTF-8 is refused rather than read with replacement characters. The decoder drops a
    // byte order mark, which editors on Windows may add and JSON.parse would reject.
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    return { ok: false, reason: `not JSON (${error instanceof Error ? error.message : String(error)})` };
  }
  const format = typeof json === "object" && json !== null && "format" in json ? json.format : undefined;
  if (format !== localFileFormat) return { ok: false, reason: `unknown format ${JSON.stringify(format ?? null)}` };
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const where = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return { ok: false, reason: `does not match the file format (${where})` };
  }
  const value = parsed.data as { id?: unknown };
  if (id !== undefined && value.id !== id) return { ok: false, reason: `its id is not its name ${id}` };
  return { ok: true, value: parsed.data };
}

export type Listed = { rel: string; stamp: Stamp };

/** An entry that is not brought in, for its name, its kind or its content, and why. */
export type Skipped = Listed & { reason: string };

export type ThreadListing = {
  /** threads/<id>/thread.json when it is a regular file. */
  threadFile: Listed | null;
  comments: Listed[];
  events: Listed[];
  /** Folder stamp, for warning about a folder without thread.json once per change. */
  folder: Listed;
  /**
   * The folder or a folder or entry in it could not be read (permissions, I/O): the listing is partial, and the scan
   * keeps the thread in SQLite as it is (ADR-025).
   */
  unreadable: boolean;
};

export type Listing = {
  project: Listed | null;
  threads: Map<string, ThreadListing>;
  screenshots: Map<string, Listed>;
  /** screenshots/ or an entry in it could not be read: the scan keeps every thread's screenshot as it is. */
  screenshotsUnreadable: boolean;
  skipped: Skipped[];
};

type Entry = { name: string; rel: string; stamp: Stamp; kind: "file" | "dir" | "link" | "other" };

async function stat(dataDir: string, rel: string): Promise<Entry | null> {
  try {
    const s = await lstat(join(dataDir, rel));
    const kind = s.isSymbolicLink() ? "link" : s.isFile() ? "file" : s.isDirectory() ? "dir" : "other";
    const name = rel.slice(rel.lastIndexOf("/") + 1);
    return { name, rel, stamp: { mtimeMs: s.mtimeMs, size: s.size }, kind };
  } catch (error) {
    // Gone between the listing and the stat (a checkout in progress): the next scan sees the new state.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Entries of a folder, temporary files left out. A missing folder has none. With `failures`, a folder or entry that
 * cannot be read (permissions, I/O) is recorded there with its reason, so that one thread nobody can read does not
 * stop the scan of the others; without it, such a failure throws and the scan keeps SQLite as it was.
 */
async function entries(dataDir: string, rel: string, failures?: Skipped[]): Promise<Entry[]> {
  const unreadable = async (target: string, error: unknown) => {
    if (!failures) throw error;
    // The real stamp, when there is one, so that the WARN comes once per path and modification time.
    const s = await lstat(join(dataDir, target)).catch(() => null);
    const stamp = s ? { mtimeMs: s.mtimeMs, size: s.size } : { mtimeMs: 0, size: 0 };
    failures.push({ rel: target, stamp, reason: `cannot read (${errnoOf(error)})` });
  };
  let names: string[];
  try {
    names = await readdir(join(dataDir, rel));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") await unreadable(rel, error);
    return [];
  }
  const found: Entry[] = [];
  for (const name of names.sort()) {
    if (isLocalTempName(name)) continue;
    try {
      const entry = await stat(dataDir, `${rel}/${name}`);
      if (entry) found.push(entry);
    } catch (error) {
      await unreadable(`${rel}/${name}`, error);
    }
  }
  return found;
}

const kindReason = (entry: Entry, expected: "file" | "dir") =>
  entry.kind === "link" ? "a symbolic link" : expected === "file" ? "not a regular file" : "not a folder";

/**
 * Lists threads/<id>/: thread.json, comments/<id>.json and events/<id>.json. Null when the folder is not there or is
 * not a real folder.
 */
export async function listThread(dataDir: string, id: string, skipped: Skipped[]): Promise<ThreadListing | null> {
  if (!(await isListedFolder(dataDir, "threads", skipped))) return null;
  const folder = await stat(dataDir, `threads/${id}`);
  if (folder?.kind !== "dir") return null;
  const failures: Skipped[] = [];
  const listing: ThreadListing = {
    threadFile: null,
    comments: [],
    events: [],
    folder: { rel: folder.rel, stamp: folder.stamp },
    unreadable: false,
  };
  for (const entry of await entries(dataDir, folder.rel, failures)) {
    if (entry.name === "thread.json") {
      if (entry.kind === "file") listing.threadFile = { rel: entry.rel, stamp: entry.stamp };
      else skipped.push({ ...entry, reason: kindReason(entry, "file") });
    } else if (entry.name === "comments" || entry.name === "events") {
      if (entry.kind !== "dir") {
        skipped.push({ ...entry, reason: kindReason(entry, "dir") });
        continue;
      }
      for (const file of await entries(dataDir, entry.rel, failures)) {
        if (!file.name.endsWith(".json") || !localFileId.test(file.name.slice(0, -5))) {
          skipped.push({ ...file, reason: "the name is not <UUID in lower case>.json" });
        } else if (file.kind !== "file") {
          skipped.push({ ...file, reason: kindReason(file, "file") });
        } else {
          listing[entry.name].push({ rel: file.rel, stamp: file.stamp });
        }
      }
    } else {
      skipped.push({ ...entry, reason: "not a name of the file format (thread.json, comments/, events/)" });
    }
  }
  skipped.push(...failures);
  listing.unreadable = failures.length > 0;
  return listing;
}

/**
 * Whether threads/ or screenshots/ is a real folder to list. A link there is refused like any other: listing through
 * it would read files outside DATA_DIR.
 */
async function isListedFolder(dataDir: string, rel: string, skipped: Skipped[]): Promise<boolean> {
  const folder = await stat(dataDir, rel);
  if (folder && folder.kind !== "dir") skipped.push({ ...folder, reason: kindReason(folder, "dir") });
  return folder?.kind === "dir";
}

/** Lists everything the scan reads: project.json, threads/ and screenshots/. */
export async function listDataDir(dataDir: string): Promise<Listing> {
  const listing: Listing = {
    project: null,
    threads: new Map(),
    screenshots: new Map(),
    screenshotsUnreadable: false,
    skipped: [],
  };
  const project = await stat(dataDir, "project.json");
  if (project?.kind === "file") listing.project = { rel: project.rel, stamp: project.stamp };
  else if (project) listing.skipped.push({ ...project, reason: kindReason(project, "file") });

  const threads = (await isListedFolder(dataDir, "threads", listing.skipped)) ? await entries(dataDir, "threads") : [];
  for (const entry of threads) {
    if (!localFileId.test(entry.name)) {
      listing.skipped.push({ ...entry, reason: "the name is not a UUID in lower case" });
    } else if (entry.kind !== "dir") {
      listing.skipped.push({ ...entry, reason: kindReason(entry, "dir") });
    } else {
      const thread = await listThread(dataDir, entry.name, listing.skipped);
      if (thread) listing.threads.set(entry.name, thread);
    }
  }

  // Screenshots are optional (people may keep them out of git), so a screenshots/ nobody can read does not stop the
  // comments from coming in.
  const shotFailures: Skipped[] = [];
  const shots = (await isListedFolder(dataDir, "screenshots", listing.skipped))
    ? await entries(dataDir, "screenshots", shotFailures)
    : [];
  listing.skipped.push(...shotFailures);
  listing.screenshotsUnreadable = shotFailures.length > 0;
  for (const entry of shots) {
    const id = entry.name.endsWith(".webp") ? entry.name.slice(0, -5) : "";
    if (!localFileId.test(id)) listing.skipped.push({ ...entry, reason: "the name is not <UUID in lower case>.webp" });
    else if (entry.kind !== "file") listing.skipped.push({ ...entry, reason: kindReason(entry, "file") });
    else listing.screenshots.set(id, { rel: entry.rel, stamp: entry.stamp });
  }
  return listing;
}

/**
 * The screenshot of one thread, for a refresh after a write. "unreadable" when screenshots/ cannot be looked into: the
 * thread keeps its screenshot as it is.
 */
export async function listScreenshot(
  dataDir: string,
  id: string,
  skipped: Skipped[],
): Promise<Listed | null | "unreadable"> {
  if (!(await isListedFolder(dataDir, "screenshots", skipped))) return null;
  let entry: Entry | null;
  try {
    entry = await stat(dataDir, `screenshots/${id}.webp`);
  } catch (error) {
    // Reported against the folder with its stamp, as the scan's listing does, so that it is one WARN for both.
    const folder = await lstat(join(dataDir, "screenshots")).catch(() => null);
    const stamp = folder ? { mtimeMs: folder.mtimeMs, size: folder.size } : { mtimeMs: 0, size: 0 };
    skipped.push({ rel: "screenshots", stamp, reason: `cannot read (${errnoOf(error)})` });
    return "unreadable";
  }
  if (!entry) return null;
  if (entry.kind === "file") return { rel: entry.rel, stamp: entry.stamp };
  skipped.push({ ...entry, reason: kindReason(entry, "file") });
  return null;
}
