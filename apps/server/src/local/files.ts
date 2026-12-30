// The local mode's files in DATA_DIR (02-01, section 6, "ローカルのコメントのファイル"; ADR-025): where they go, the
// bytes the server writes, and the checks at start-up. Paths here are relative to DATA_DIR with "/" separators.
import { lstatSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  type Anchor,
  CommentFile,
  EventFile,
  isLocalTempName,
  localFileFormat,
  localFileId,
  ProjectFile,
  ThreadFile,
} from "@wild-thread/contract";
import type { z } from "zod";
import { type Config, databasePath } from "../config";

export const projectFilePath = "project.json";
const gitignoreFilePath = ".gitignore";
export const threadsDir = "threads";
export const screenshotsDir = "screenshots";
export const threadDir = (threadId: string) => `${threadsDir}/${threadId}`;
export const threadFilePath = (threadId: string) => `${threadDir(threadId)}/thread.json`;
export const commentFilePath = (threadId: string, id: string) => `${threadDir(threadId)}/comments/${id}.json`;
export const eventFilePath = (threadId: string, id: string) => `${threadDir(threadId)}/events/${id}.json`;

/** The folder of this PC's working SQLite. */
const workDir = ".local";

/** The working SQLite as servers up to 0.2.0 named it, with its WAL files. */
const oldDatabaseFiles = ["wild-thread.sqlite", "wild-thread.sqlite-wal", "wild-thread.sqlite-shm"];

/** The lines the server keeps in .wild-thread/.gitignore: the working SQLite and files being written. */
const gitignoreLines = [`${workDir}/`, "*.tmp"];

/**
 * Two spaces, keys in the order the object was built, and a final newline. The same content comes out byte for byte
 * the same on every PC, so two people writing the same project.json give git no conflict.
 */
function serialize<S extends z.ZodType>(schema: S, value: z.input<S>): string {
  // Never write a file this server (or another PC) would refuse to read; a time past year 9999 would be one.
  const checked = schema.safeParse(value);
  if (!checked.success) throw new Error(`refusing to write an invalid file: ${checked.error.message}`);
  return `${JSON.stringify(value, null, 2)}\n`;
}

export const projectFileText = (name: string): string => serialize(ProjectFile, { format: localFileFormat, name });

export function threadFileText(thread: Omit<ThreadFile, "format">): string {
  const a: Anchor = thread.anchor;
  return serialize(ThreadFile, {
    format: localFileFormat,
    id: thread.id,
    pagePath: thread.pagePath,
    anchor: {
      version: a.version,
      kind: a.kind,
      selector: a.selector,
      text: a.text,
      prefix: a.prefix,
      suffix: a.suffix,
    },
    pageVersion: thread.pageVersion,
    firstCommentId: thread.firstCommentId,
    createdAt: thread.createdAt,
  });
}

export const commentFileText = (c: Omit<CommentFile, "format">): string =>
  serialize(CommentFile, {
    format: localFileFormat,
    id: c.id,
    authorName: c.authorName,
    body: c.body,
    createdAt: c.createdAt,
  });

export const eventFileText = (e: Omit<EventFile, "format">): string =>
  serialize(EventFile, { format: localFileFormat, id: e.id, type: e.type, byName: e.byName, at: e.at });

/**
 * Writes `.<name>.tmp` in the target's folder and renames it over the target, so that a reader (this server's scan,
 * git, an AI agent) never sees half a file. A temporary file left by a failure is removed at the next start-up.
 */
export async function writeFileAtomic(path: string, data: string | Uint8Array): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `.${basename(path)}.tmp`);
  // Whatever is left at the temporary name goes first (rm removes a link itself, not what it points to); "wx" then
  // creates a new file and never writes through a link put there meanwhile.
  await rm(temp, { force: true, recursive: true });
  await writeFile(temp, data, { flag: "wx" });
  await rename(temp, path);
}

/**
 * Refuses a path whose folders inside DATA_DIR include a symbolic link or a file. The folder is the repository's, so
 * anyone who can push could put a link there, and writing or removing through it would reach outside DATA_DIR.
 */
async function assertRealFolders(dataDir: string, rel: string): Promise<void> {
  let path = dataDir;
  for (const part of rel.split("/").slice(0, -1)) {
    path = join(path, part);
    const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    // The rest of the path does not exist yet; mkdir makes real folders.
    if (stat === null) return;
    if (!stat.isDirectory()) throw new Error(`${rel}: ${part} is not a folder (a symbolic link or a file)`);
  }
}

/** How the local mode changes files. Tests replace it to record the order of writes or to make them fail. */
export type FileWriter = {
  write(rel: string, data: string | Uint8Array): Promise<void>;
  /** Removes a file or a folder with everything in it; a missing one is fine. */
  remove(rel: string): Promise<void>;
};

export function fileWriter(dataDir: string): FileWriter {
  return {
    async write(rel, data) {
      await assertRealFolders(dataDir, rel);
      await writeFileAtomic(join(dataDir, rel), data);
    },
    // rm removes a link at `rel` itself, not what it points to.
    async remove(rel) {
      await assertRealFolders(dataDir, rel);
      await rm(join(dataDir, rel), { recursive: true, force: true });
    },
  };
}

/**
 * Creates .gitignore with the server's lines when there is none, or adds the lines it lacks; lines people added stay.
 * Keeps the working SQLite and temporary files out of the repository. Throws, so that the server does not start, when
 * .gitignore is a symbolic link or not a file: following a link would copy what it points to into the repository.
 *
 * .local/ also ignores itself: the server keeps running while git switches to a branch that has no
 * .wild-thread/.gitignore, and there git would offer the working SQLite for a commit.
 */
export async function ensureGitignore(dataDir: string): Promise<void> {
  const path = join(dataDir, gitignoreFilePath);
  const kind = await lstat(path).then(
    (s) => (s.isFile() ? "file" : "other"),
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "missing";
      throw error;
    },
  );
  if (kind === "other") {
    throw new Error(`${path} is a symbolic link or not a file; make it a regular file (ADR-025)`);
  }
  // Written only when it is missing or differs: a server that was set up before still has to start on a full disk.
  const inner = join(dataDir, workDir, gitignoreFilePath);
  const isFile = lstatSync(inner, { throwIfNoEntry: false })?.isFile();
  if (!isFile || (await readFile(inner, "utf8")) !== "*\n") await writeFileAtomic(inner, "*\n");
  const current = kind === "missing" ? null : await readFile(path, "utf8");
  if (current === null) {
    await writeFileAtomic(path, `${gitignoreLines.join("\n")}\n`);
    return;
  }
  const present = new Set(current.split(/\r?\n/).map((line) => line.trim()));
  const missing = gitignoreLines.filter((line) => !present.has(line));
  if (missing.length === 0) return;
  const separator = current === "" || current.endsWith("\n") ? "" : "\n";
  await writeFileAtomic(path, `${current}${separator}${missing.join("\n")}\n`);
}

/**
 * Removes the working SQLite of servers up to 0.2.0. Some were committed by mistake: for others who switched to that
 * branch, git replaced their own with it, and their comments were saved under the committer's name. Nothing in the
 * file tells whose it is, so this server neither opens it nor takes the name over from it (ADR-025). With it gone, the
 * next commit of .wild-thread/ takes a committed one out of the branch. Paths that cannot be removed come back in
 * `kept` with the first error.
 */
export async function removeOldDatabase(dataDir: string): Promise<{ removed: number; kept: string[]; error: unknown }> {
  let removed = 0;
  const kept: string[] = [];
  let error: unknown;
  for (const name of oldDatabaseFiles) {
    try {
      // unlink removes a link itself, not what it points to, and leaves a folder.
      await unlink(join(dataDir, workDir, name));
      removed += 1;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") continue;
      kept.push(`${workDir}/${name}`);
      error ??= cause;
    }
  }
  return { removed, kept, error };
}

/**
 * The start-up check of ADR-025: refuses a DATA_DIR that holds the other mode's data, so that a server started without
 * WILD_THREAD_MODE=local does not put a shared database and its key into a repository, and a local server does not
 * mix its files into a shared one.
 */
export function assertDataDirMatchesMode(config: Pick<Config, "mode" | "dataDir">): void {
  const entry = (name: string) => lstatSync(join(config.dataDir, name), { throwIfNoEntry: false });
  const found = (names: string[]) => names.filter((name) => entry(name) !== undefined);
  if (config.mode === "shared") {
    const local = found([projectFilePath, threadsDir]);
    if (local.length > 0) {
      throw new Error(
        `DATA_DIR ${config.dataDir} holds the local mode's comment files (${local.join(", ")}), but WILD_THREAD_MODE is shared. ` +
          "Start with WILD_THREAD_MODE=local, or give the shared server a DATA_DIR of its own",
      );
    }
    return;
  }
  const shared = found(["wild-thread.sqlite", "secret"]);
  if (shared.length > 0) {
    throw new Error(
      `DATA_DIR ${config.dataDir} holds a shared server's data (${shared.join(", ")}), but WILD_THREAD_MODE is local. ` +
        "Start with WILD_THREAD_MODE=shared, or give the local server the repository's .wild-thread folder",
    );
  }
  // The working SQLite goes in .local/; through a link it would land outside, and git ignores ".local/" only as a folder.
  const work = entry(workDir);
  if (work && !work.isDirectory()) {
    throw new Error(`${join(config.dataDir, workDir)} is a symbolic link or a file; make it a folder or remove it`);
  }
  // The same goes for a link in place of the SQLite: git puts a committed one over the ignored file without asking.
  const path = databasePath(config);
  const database = lstatSync(path, { throwIfNoEntry: false });
  if (database && !database.isFile()) throw new Error(`${path} is a symbolic link or not a file; remove it`);
}

/** Names in a folder; a folder that is not there has none. */
async function namesIn(path: string): Promise<string[]> {
  return readdir(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  });
}

/** Whether `path` is a folder itself, not a symbolic link to one: the server never follows links in DATA_DIR. */
async function isRealDir(path: string): Promise<boolean> {
  return lstat(path).then(
    (stat) => stat.isDirectory(),
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
}

/**
 * Removes the temporary files (`.<name>.tmp`) a write left behind when the server stopped in the middle of it. Looks
 * only where the server writes: DATA_DIR itself, the thread folders and their comments/ and events/, and screenshots/.
 */
export async function removeTempFiles(dataDir: string): Promise<number> {
  const dirs = [dataDir, join(dataDir, screenshotsDir)];
  const threads = (await isRealDir(join(dataDir, threadsDir))) ? await namesIn(join(dataDir, threadsDir)) : [];
  for (const name of threads) {
    const dir = join(dataDir, threadsDir, name);
    if (!localFileId.test(name) || !(await isRealDir(dir))) continue;
    dirs.push(dir, join(dir, "comments"), join(dir, "events"));
  }
  let removed = 0;
  for (const dir of dirs) {
    if (!(await isRealDir(dir))) continue;
    for (const name of await namesIn(dir)) {
      if (!isLocalTempName(name)) continue;
      const path = join(dir, name);
      if (!(await lstat(path)).isFile()) continue;
      await rm(path, { force: true });
      removed += 1;
    }
  }
  return removed;
}
