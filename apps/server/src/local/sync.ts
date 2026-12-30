// The local mode keeps its comments in the repository's .wild-thread/ files and SQLite as a working copy of them
// (ADR-025). Writes (this PC's operations) change the files first and SQLite after; the scan (other people's files,
// every 3 seconds) changes SQLite only and never touches a file. Both run one at a time under one lock, so a scan
// never reads an operation of this server half done.
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import {
  CommentFile,
  EventFile,
  type ImportFile,
  localJsonMaxBytes,
  localScreenshotMaxBytes,
  ProjectFile,
  ThreadFile,
  type ThreadStatus,
} from "@wild-thread/contract";
import { count, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import type { Db, Queryable } from "../db/client";
import * as t from "../db/schema";
import { KeyedLock } from "../keyed-lock";
import type { Logger } from "../log";
import { apiError } from "../rpc/errors";
import { freshComments, type ImportResult } from "../rpc/import";
import { projectId } from "../rpc/threads";
import { isWebp, screenshotPath } from "../screenshots";
import {
  commentFilePath,
  commentFileText,
  eventFilePath,
  eventFileText,
  type FileWriter,
  fileWriter,
  projectFilePath,
  projectFileText,
  screenshotsDir,
  threadDir,
  threadFilePath,
  threadFileText,
} from "./files";
import {
  type Listed,
  type Listing,
  listDataDir,
  listScreenshot,
  listThread,
  parseLocalJson,
  readRegularFile,
  type Skipped,
  type Stamp,
  sameStamp,
  type ThreadListing,
} from "./read";

/** How often the scan looks at the folder (ADR-025). */
const scanIntervalMs = 3000;

/** A thread as its valid files say, with the comments it holds (its first comment included). */
type ThreadState = {
  comments: CommentFile[];
  events: EventFile[];
  status: ThreadStatus;
};

type ThreadRead = {
  id: string;
  listing: ThreadListing | null;
  thread: ThreadFile | null;
  /** thread.json as listed, when it was there to read; set whenever `thread` is. */
  threadListed: Listed | null;
  comments: { file: CommentFile; listed: Listed }[];
  events: EventFile[];
  /** "keep": the screenshot could not be looked at, so the thread keeps what SQLite has. */
  screenshot: boolean | "keep";
  /** Every file read for the thread, whatever its content, with its stamp. */
  listed: Listed[];
  /** Files whose content was refused; read again at every scan. */
  rejected: Skipped[];
  /** Files listed but gone by the time they were read (a checkout in progress). */
  missing: string[];
  /**
   * A folder or file of the thread could not be read (permissions, I/O). The scan keeps the thread in SQLite as it is
   * and tries again at the next one; dropping it would lose this PC's anchor results for a passing failure (ADR-025).
   */
  unreadable: boolean;
};

type Write = { rel: string; data: string | Uint8Array };

type ProjectRead = { kind: "ok"; name: string; stamp: Stamp } | { kind: "missing" } | { kind: "invalid" };

const time = (iso: string) => Date.parse(iso);

/** The latest record decides the state: the latest `at`, then the larger id (ADR-025). None means open. */
function latestEvent(events: EventFile[]): EventFile | null {
  let latest: EventFile | null = null;
  for (const e of events) {
    if (!latest) {
      latest = e;
      continue;
    }
    const d = time(e.at) - time(latest.at);
    if (d > 0 || (d === 0 && e.id > latest.id)) latest = e;
  }
  return latest;
}

const statusOf = (events: EventFile[]): ThreadStatus =>
  latestEvent(events)?.type === "resolved" ? "resolved" : "open";

/** "Now", or 1ms after `latest`, whichever is later: this PC's operation counts even if its clock is behind (ADR-025). */
const after = (now: Date, latest: number[]) => new Date(Math.max(now.getTime(), ...latest.map((at) => at + 1)));

/** Values equal as SQLite stores them; Drizzle reads timestamps back as Date. */
function sameValues(current: Record<string, unknown>, wanted: Record<string, unknown>): boolean {
  return Object.entries(wanted).every(([key, value]) => {
    const now = current[key];
    if (value instanceof Date) return now instanceof Date && now.getTime() === value.getTime();
    return now === value;
  });
}

/** The ID a comment or event file's name gives it: threads/<thread>/comments/<id>.json. */
const idOfJson = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1, -".json".length);

/** Whether a path is one of a thread's files: in its folder, or its screenshot. */
const belongsTo = (rel: string, id: string) => rel.startsWith(`${threadDir(id)}/`) || rel === screenshotPath(id);

/** Which thread a path belongs to, or "project" for project.json. */
function ownerOf(rel: string): string | null {
  if (rel === projectFilePath) return "project";
  const thread = /^threads\/([^/]+)\//.exec(rel);
  if (thread?.[1]) return thread[1];
  const shot = /^screenshots\/([^/]+)\.webp$/.exec(rel);
  return shot?.[1] ?? null;
}

export type LocalSyncOptions = {
  db: Db;
  log: Logger;
  dataDir: string;
  /** Current time; tests replace it. */
  now?: () => Date;
  /** Replaces how files are written; tests record the order of writes or make them fail. */
  files?: FileWriter;
};

export class LocalSync {
  private readonly db: Db;
  private readonly log: Logger;
  private readonly dataDir: string;
  private readonly files: FileWriter;
  private readonly now: () => Date;
  private readonly lock = new KeyedLock();
  /** Stamps of the files the last scan or refresh listed. */
  private stamps = new Map<string, Stamp>();
  /** Files whose content was refused: read again at every scan, since what they depend on may change. */
  private rejected = new Set<string>();
  /** Files whose content SQLite holds. Only their disappearance counts as removed (02-01, section 11). */
  private readonly counted = new Set<string>();
  /**
   * Threads to read again at the next scan whatever their stamps: they, or their screenshot, could not be read
   * (SQLite keeps them as they were meanwhile), and a fix such as chmod leaves the stamps as they are.
   */
  private retry = new Set<string>();
  /** Files from elsewhere that a refresh brought in or found gone; logged with the next scan's count. */
  private pendingFiles = 0;
  private pendingRemoved = 0;
  /** The modification time each skipped path was last warned about: one WARN per path and time (ADR-025). */
  private readonly warned = new Map<string, number>();
  /** The name the last readable project.json had; used while project.json cannot be read. */
  private lastProjectName: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor({ db, log, dataDir, now = () => new Date(), files }: LocalSyncOptions) {
    this.db = db;
    this.log = log;
    this.dataDir = dataDir;
    this.now = now;
    this.files = files ?? fileWriter(dataDir);
  }

  private locked<T>(task: () => Promise<T>): Promise<T> {
    return this.lock.run("files", task);
  }

  /** Whether auth.setupLocal has made the owner; the scan starts only after that (ADR-025). */
  private isSetUp(): boolean {
    return (this.db.select({ n: count() }).from(t.user).get()?.n ?? 0) > 0;
  }

  // ---- the scan ----

  /** Brings the files into SQLite once, if the server is set up. */
  async scan(): Promise<void> {
    if (!this.isSetUp()) return;
    await this.locked(() => this.scanLocked());
  }

  /** Scans now and then every 3 seconds until stop(). A failed scan is logged and tried again at the next one. */
  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const tick = async () => {
      try {
        await this.scan();
      } catch (error) {
        this.log.error({ event: "local.scan_failed", error });
      }
      if (this.running) this.timer = setTimeout(tick, scanIntervalMs);
    };
    await tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private warnOnce(entry: Skipped): void {
    if (this.warned.get(entry.rel) === entry.stamp.mtimeMs) return;
    this.warned.set(entry.rel, entry.stamp.mtimeMs);
    this.log.warn({ event: "local.file_skipped", path: entry.rel, reason: entry.reason });
  }

  /** `setUp` runs in the transaction that brings the files in: `before` them and `after` them. */
  private async scanLocked(setUp?: Record<"before" | "after", (tx: Queryable) => void>): Promise<Listing> {
    const listing = await listDataDir(this.dataDir);
    for (const entry of listing.skipped) this.warnOnce(entry);
    for (const [id, shot] of listing.screenshots) {
      const thread = listing.threads.get(id);
      if (!thread?.threadFile && !thread?.unreadable) {
        this.warnOnce({ ...shot, reason: `no thread ${id} (threads/${id}/thread.json) to show it with` });
      }
    }

    // What cannot be read now keeps the stamps it had, as SQLite keeps its rows.
    const current = new Map<string, Stamp>();
    const keepStamps = (match: (rel: string) => boolean) => {
      for (const [rel, stamp] of this.stamps) if (match(rel)) current.set(rel, stamp);
    };
    if (listing.project) current.set(listing.project.rel, listing.project.stamp);
    for (const [id, thread] of listing.threads) {
      if (thread.unreadable) {
        keepStamps((rel) => rel.startsWith(`${threadDir(id)}/`));
        continue;
      }
      for (const file of [thread.threadFile, ...thread.comments, ...thread.events]) {
        if (file) current.set(file.rel, file.stamp);
      }
    }
    if (listing.screenshotsUnreadable) keepStamps((rel) => rel.startsWith(`${screenshotsDir}/`));
    else for (const shot of listing.screenshots.values()) current.set(shot.rel, shot.stamp);

    const dirty = new Set<string>(this.retry);
    for (const [rel, stamp] of current) {
      if (!sameStamp(this.stamps.get(rel), stamp) || this.rejected.has(rel)) {
        const owner = ownerOf(rel);
        if (owner) dirty.add(owner);
      }
    }
    for (const rel of this.stamps.keys()) {
      if (current.has(rel)) continue;
      const owner = ownerOf(rel);
      if (owner) dirty.add(owner);
    }
    // Rows without a thread.json: deleted elsewhere, or deleted while this server was not running. A folder left with
    // files the listing skips (.DS_Store, an empty comments/) would otherwise keep the row forever.
    for (const { id } of this.db.select({ id: t.thread.id }).from(t.thread).all()) {
      if (!listing.threads.get(id)?.threadFile) dirty.add(id);
    }

    const project = dirty.delete("project") && listing.project ? await this.readProject() : null;
    const reads: ThreadRead[] = [];
    // In ID order, so that of two threads holding the same comment ID and read in the same scan, the smaller ID is
    // read first and keeps it (ADR-025: the one read first). A thread brought in by an earlier scan keeps it anyway.
    for (const id of [...dirty].sort()) {
      const shot = listing.screenshotsUnreadable ? "unreadable" : (listing.screenshots.get(id) ?? null);
      reads.push(await this.readThread(id, listing.threads.get(id) ?? null, shot));
    }
    // undefined: a thread that could not be read, left as it is.
    const states = this.db.transaction((tx) => {
      setUp?.before(tx);
      if (project?.kind === "ok") this.saveProjectNameIfChanged(tx, project.name);
      const applied = reads.map((read) => (read.unreadable ? undefined : this.applyThread(tx, read)));
      setUp?.after(tx);
      return applied;
    });

    // SQLite changed: only now does the bookkeeping follow, so that a scan that fails leaves it for the next one.
    let files = this.pendingFiles;
    let removed = this.pendingRemoved;
    const rejected = new Set<string>();
    if (this.counted.has(projectFilePath) && !current.has(projectFilePath)) {
      this.counted.delete(projectFilePath);
      removed += 1;
    }
    if (project?.kind === "ok") {
      if (!this.counted.has(projectFilePath) || !sameStamp(this.stamps.get(projectFilePath), project.stamp)) files += 1;
      this.counted.add(projectFilePath);
    } else if (project) {
      this.counted.delete(projectFilePath);
      if (project.kind === "invalid") rejected.add(projectFilePath);
      else current.delete(projectFilePath);
    }
    const retry = new Set<string>();
    for (const [i, read] of reads.entries()) {
      for (const entry of read.rejected) rejected.add(entry.rel);
      // Gone between the listing and the read: unseen, so that the file is read when it is back, whatever its stamp.
      for (const rel of read.missing) current.delete(rel);
      const state = states[i];
      // A screenshot that could not be read (one file; not all of screenshots/) is looked at again at the next scan.
      if (state === undefined || (read.screenshot === "keep" && !listing.screenshotsUnreadable)) retry.add(read.id);
      if (state === undefined) continue;
      const counts = this.recount(read, state !== null, new Set());
      files += counts.fresh;
      removed += counts.removed;
    }
    if (listing.screenshotsUnreadable) {
      for (const rel of this.rejected) if (rel.startsWith(`${screenshotsDir}/`)) rejected.add(rel);
    }

    this.stamps = current;
    this.rejected = rejected;
    this.retry = retry;
    this.pendingFiles = 0;
    this.pendingRemoved = 0;
    const present = new Set([...current.keys(), ...listing.skipped.map((s) => s.rel)]);
    for (const thread of listing.threads.values()) present.add(thread.folder.rel);
    for (const rel of this.warned.keys()) if (!present.has(rel)) this.warned.delete(rel);
    if (files > 0 || removed > 0) this.log.info({ event: "local.imported", files, removed });
    return listing;
  }

  /**
   * Brings `counted` up to date for a thread just read and applied or dropped, before `stamps` moves on. Returns the files SQLite
   * now holds that it did not hold as they are (`fresh`: from elsewhere, or all of them at the first scan after a
   * start) and the ones it held that are gone (`removed`). `own` are the files the current operation wrote, which are
   * this PC's and counted as neither.
   */
  private recount(read: ThreadRead, applied: boolean, own: Set<string>): { fresh: number; removed: number } {
    const keepShot = read.screenshot === "keep" ? screenshotPath(read.id) : null;
    const listed = new Set(read.listed.map((file) => file.rel));
    const held = new Set<string>();
    let removed = 0;
    for (const rel of this.counted) {
      if (!belongsTo(rel, read.id) || rel === keepShot) continue;
      held.add(rel);
      this.counted.delete(rel);
      if (!listed.has(rel) && !own.has(rel)) removed += 1;
    }
    if (!applied) return { fresh: 0, removed };
    let fresh = 0;
    for (const file of read.listed) {
      if (read.rejected.some((r) => r.rel === file.rel)) continue;
      const known = held.has(file.rel) && sameStamp(this.stamps.get(file.rel), file.stamp);
      if (!known && !own.has(file.rel)) fresh += 1;
      this.counted.add(file.rel);
    }
    return { fresh, removed };
  }

  /**
   * Re-reads threads after this server wrote to them, so that SQLite follows their files at once. One transaction for
   * all of them, so that an operation touching several threads (an import) comes in whole or not at all. Throws when
   * a thread cannot be read: the operation then cannot know the thread's state. Files from elsewhere that come in
   * here are logged with the next scan's count.
   */
  private async refreshLocked(ids: string[], own: Set<string> = new Set()): Promise<(ThreadState | null)[]> {
    const reads: ThreadRead[] = [];
    for (const id of ids) {
      const skipped: Skipped[] = [];
      const listing = await listThread(this.dataDir, id, skipped);
      const shot = await listScreenshot(this.dataDir, id, skipped);
      for (const entry of skipped) this.warnOnce(entry);
      const read = await this.readThread(id, listing, shot);
      if (read.unreadable) throw new Error(`thread ${id}: some of its files cannot be read`);
      reads.push(read);
    }
    const states = this.db.transaction((tx) => reads.map((read) => this.applyThread(tx, read)));
    for (const [i, read] of reads.entries()) {
      const counts = this.recount(read, states[i] !== null, own);
      this.pendingFiles += counts.fresh;
      this.pendingRemoved += counts.removed;
      const keepShot = read.screenshot === "keep" ? screenshotPath(read.id) : null;
      for (const rel of [...this.stamps.keys()]) {
        if (belongsTo(rel, read.id) && rel !== keepShot) this.stamps.delete(rel);
      }
      for (const rel of [...this.rejected]) if (belongsTo(rel, read.id)) this.rejected.delete(rel);
      for (const file of read.listed) this.stamps.set(file.rel, file.stamp);
      for (const entry of read.rejected) this.rejected.add(entry.rel);
      if (keepShot) this.retry.add(read.id);
      else this.retry.delete(read.id);
    }
    return states;
  }

  /** Forgets what the scan knew of a thread this server deleted, so that what is left of it reads as new. */
  private forget(id: string): void {
    for (const rel of [...this.stamps.keys()]) if (belongsTo(rel, id)) this.stamps.delete(rel);
    for (const rel of [...this.rejected]) if (belongsTo(rel, id)) this.rejected.delete(rel);
    for (const rel of [...this.counted]) if (belongsTo(rel, id)) this.counted.delete(rel);
    this.retry.delete(id);
  }

  private async readThread(
    id: string,
    listing: ThreadListing | null,
    shot: Listed | null | "unreadable",
  ): Promise<ThreadRead> {
    const read: ThreadRead = {
      id,
      listing,
      thread: null,
      threadListed: null,
      comments: [],
      events: [],
      screenshot: false,
      listed: [],
      rejected: [],
      missing: [],
      unreadable: listing?.unreadable ?? false,
    };
    /** `name` is the ID the file's name gives it. Null when the file is refused, cannot be read, or is gone. */
    const json = async <S extends z.ZodType>(file: Listed, schema: S, name: string): Promise<z.output<S> | null> => {
      const bytes = await readRegularFile(join(this.dataDir, file.rel), localJsonMaxBytes);
      // Gone since the listing (a checkout in progress): the next scan sees the new state.
      if (!bytes.ok && bytes.missing) {
        read.missing.push(file.rel);
        return null;
      }
      if (!bytes.ok && bytes.io) {
        read.unreadable = true;
        this.warnOnce({ ...file, reason: bytes.reason });
        return null;
      }
      read.listed.push(file);
      const parsed = bytes.ok ? parseLocalJson(bytes.value, schema, name) : bytes;
      if (parsed.ok) return parsed.value;
      read.rejected.push({ ...file, reason: parsed.reason });
      return null;
    };

    const threadFile = listing?.threadFile ?? null;
    if (threadFile) {
      read.thread = await json(threadFile, ThreadFile, id);
      if (read.listed.includes(threadFile)) read.threadListed = threadFile;
    }
    for (const file of listing?.comments ?? []) {
      const comment = await json(file, CommentFile, idOfJson(file.rel));
      if (comment) read.comments.push({ file: comment, listed: file });
    }
    for (const file of listing?.events ?? []) {
      const event = await json(file, EventFile, idOfJson(file.rel));
      if (event) read.events.push(event);
    }
    if (shot === "unreadable") {
      read.screenshot = "keep";
    } else if (shot) {
      const bytes = await readRegularFile(join(this.dataDir, shot.rel), localScreenshotMaxBytes);
      if (!bytes.ok && bytes.io) {
        read.screenshot = "keep";
        this.warnOnce({ ...shot, reason: bytes.reason });
      } else if (!bytes.ok && bytes.missing) {
        read.missing.push(shot.rel);
      } else {
        read.listed.push(shot);
        if (bytes.ok && isWebp(bytes.value)) read.screenshot = true;
        else read.rejected.push({ ...shot, reason: bytes.ok ? "not a WebP image" : bytes.reason });
      }
    }
    for (const entry of read.rejected) this.warnOnce(entry);
    return read;
  }

  /**
   * Makes SQLite hold what the thread's files say, writing only what differs. Keeps the columns that are not in the
   * files: where the anchor was found, lost_at and the site URLs (ADR-025). Returns the thread's state, or null when
   * its files do not make a thread.
   */
  private applyThread(tx: Queryable, read: ThreadRead): ThreadState | null {
    const { id } = read;
    const drop = () => {
      tx.delete(t.thread).where(eq(t.thread.id, id)).run();
      return null;
    };
    if (!read.thread) {
      // A thread.json that is there but refused has been warned about already.
      if (read.listing && !read.threadListed) {
        this.warnOnce({ ...read.listing.folder, reason: "a thread folder without thread.json" });
      }
      return drop();
    }
    const thread = read.thread;

    // A comment ID another thread already holds stays with that thread (the one read first, ADR-025).
    const ids = read.comments.map((c) => c.file.id);
    const holders = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 500) {
      const rows = tx
        .select({ id: t.comment.id, threadId: t.comment.threadId })
        .from(t.comment)
        .where(inArray(t.comment.id, ids.slice(i, i + 500)))
        .all();
      for (const row of rows) holders.set(row.id, row.threadId);
    }
    const comments: CommentFile[] = [];
    for (const { file, listed } of read.comments) {
      const holder = holders.get(file.id);
      if (holder !== undefined && holder !== id) {
        const entry = { ...listed, reason: `the comment ID is already in thread ${holder}` };
        read.rejected.push(entry);
        this.warnOnce(entry);
      } else {
        comments.push(file);
      }
    }
    if (!comments.some((c) => c.id === thread.firstCommentId)) {
      if (read.threadListed) {
        this.warnOnce({
          ...read.threadListed,
          reason: `its first comment ${thread.firstCommentId} is not a valid file in comments/`,
        });
      }
      return drop();
    }

    const existing = tx.select().from(t.thread).where(eq(t.thread.id, id)).get();
    const latest = latestEvent(read.events);
    const resolved = latest?.type === "resolved";
    const updatedAt = Math.max(
      time(thread.createdAt),
      ...comments.map((c) => time(c.createdAt)),
      ...read.events.map((e) => time(e.at)),
    );
    const row = {
      id,
      projectId,
      pagePath: thread.pagePath,
      anchorVersion: thread.anchor.version,
      firstCommentId: thread.firstCommentId,
      anchorKind: thread.anchor.kind,
      anchorSelector: thread.anchor.selector,
      anchorText: thread.anchor.text,
      anchorPrefix: thread.anchor.prefix,
      anchorSuffix: thread.anchor.suffix,
      screenshotPath:
        read.screenshot === "keep" ? (existing?.screenshotPath ?? null) : read.screenshot ? screenshotPath(id) : null,
      pageVersion: thread.pageVersion,
      status: resolved ? ("resolved" as const) : ("open" as const),
      resolvedBy: null,
      resolvedByName: resolved && latest ? latest.byName : null,
      resolvedAt: resolved && latest ? new Date(latest.at) : null,
      createdBy: null,
      createdAt: new Date(thread.createdAt),
      updatedAt: new Date(updatedAt),
    };
    if (!existing) tx.insert(t.thread).values(row).run();
    else if (!sameValues(existing, row)) tx.update(t.thread).set(row).where(eq(t.thread.id, id)).run();

    const stored = new Map(
      tx
        .select()
        .from(t.comment)
        .where(eq(t.comment.threadId, id))
        .all()
        .map((c) => [c.id, c]),
    );
    for (const c of comments) {
      const wanted = {
        id: c.id,
        threadId: id,
        userId: null,
        authorName: c.authorName,
        body: c.body,
        createdAt: new Date(c.createdAt),
      };
      const current = stored.get(c.id);
      if (!current) tx.insert(t.comment).values(wanted).run();
      else if (!sameValues(current, wanted)) tx.update(t.comment).set(wanted).where(eq(t.comment.id, c.id)).run();
      stored.delete(c.id);
    }
    for (const gone of stored.keys()) tx.delete(t.comment).where(eq(t.comment.id, gone)).run();

    return { comments, events: read.events, status: resolved ? "resolved" : "open" };
  }

  // ---- project.json ----

  private async readProject(): Promise<ProjectRead> {
    const path = join(this.dataDir, projectFilePath);
    const stamp = await lstat(path).then(
      (s) => ({ mtimeMs: s.mtimeMs, size: s.size }),
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      },
    );
    if (!stamp) return { kind: "missing" };
    const bytes = await readRegularFile(path, localJsonMaxBytes);
    if (!bytes.ok && bytes.missing) return { kind: "missing" };
    const parsed = bytes.ok ? parseLocalJson(bytes.value, ProjectFile) : bytes;
    if (!parsed.ok) {
      this.warnOnce({ rel: projectFilePath, stamp, reason: parsed.reason });
      return { kind: "invalid" };
    }
    this.lastProjectName = parsed.value.name;
    return { kind: "ok", name: parsed.value.name, stamp };
  }

  /** The name to use while project.json cannot be read: the last one read, which SQLite keeps across restarts. */
  private previousProjectName(): string | null {
    if (this.lastProjectName !== null) return this.lastProjectName;
    const row = this.db.select({ name: t.project.name }).from(t.project).where(eq(t.project.id, projectId)).get();
    return row?.name ?? null;
  }

  private saveProjectName(tx: Queryable, name: string, at: Date): void {
    tx.insert(t.project)
      .values({ id: projectId, name, mode: "local", createdAt: at, updatedAt: at })
      .onConflictDoUpdate({ target: t.project.id, set: { name, updatedAt: at } })
      .run();
  }

  /** Leaves the project's update time alone when its name is the same. */
  private saveProjectNameIfChanged(tx: Queryable, name: string): void {
    const stored = tx.select({ name: t.project.name }).from(t.project).where(eq(t.project.id, projectId)).get();
    if (stored?.name !== name) this.saveProjectName(tx, name, this.now());
  }

  /**
   * The project name site.check shows before set-up (02-01, section 5): project.json's, or while it cannot be read,
   * the last one read. Null when there is no project.json. Under the lock, as reading it records the name.
   */
  projectNameBeforeSetUp(): Promise<string | null> {
    return this.locked(async () => {
      const read = await this.readProject();
      if (read.kind === "ok") return read.name;
      return read.kind === "invalid" ? this.previousProjectName() : null;
    });
  }

  /**
   * auth.setupLocal (ADR-025): takes the name from project.json when there is one; otherwise needs `projectName` and
   * writes project.json. Saves the project, brings in every file and calls `createOwner` in one transaction, so that
   * a failure leaves the server not set up, with project.json as it was, and the call can be retried. A name this call
   * wrote is not left in SQLite either, where it would outlive the file as the last name read.
   */
  async setUp<T>(projectName: string | undefined, at: Date, createOwner: (tx: Queryable) => T): Promise<T> {
    return this.locked(async () => {
      if (this.isSetUp()) throw apiError("ALREADY_SET_UP", "this server is already set up");
      const read = await this.readProject();
      const known = read.kind === "ok" ? read.name : read.kind === "invalid" ? this.previousProjectName() : null;
      const name = known ?? projectName;
      if (name === undefined) {
        throw apiError("VALIDATION", "projectName: required while the repository has no project.json");
      }
      const writes = known === null ? [{ rel: projectFilePath, data: projectFileText(name) }] : [];
      let user!: T;
      await this.writeAll(writes, [], async () => {
        this.stamps.clear();
        this.rejected.clear();
        this.counted.clear();
        this.retry.clear();
        this.pendingFiles = 0;
        this.pendingRemoved = 0;
        // The project.json written here is this PC's: the scan neither reads it again nor counts it.
        if (writes.length > 0) this.stamps.set(projectFilePath, await this.stampOf(projectFilePath));
        await this.scanLocked({
          // First, as the threads refer to the project, which the scan makes only from a project.json it reads.
          before: (tx) => this.saveProjectName(tx, name, at),
          after: (tx) => {
            user = createOwner(tx);
          },
        });
      });
      if (writes.length > 0) this.counted.add(projectFilePath);
      this.lastProjectName = name;
      return user;
    });
  }

  // ---- writes (this PC's operations) ----

  /**
   * Writes files in order, then runs `follow`, which brings them into SQLite in one transaction and is given the paths
   * written. If a write or `follow` fails, puts back what was at each path before (removing what was not there) and
   * removes the new thread folders it made, so that a failed operation leaves the files as they were (ADR-025): it
   * neither takes effect at the next scan nor doubles when sent again. Then throws, and the caller answers UNEXPECTED.
   */
  private async writeAll<R>(
    writes: Write[],
    newFolders: string[],
    follow: (written: Set<string>) => Promise<R>,
  ): Promise<R> {
    const done: { rel: string; previous: Uint8Array | null }[] = [];
    try {
      for (const w of writes) {
        const previous = await this.previousOf(w.rel);
        await this.files.write(w.rel, w.data);
        done.push({ rel: w.rel, previous });
      }
      return await follow(new Set(done.map((d) => d.rel)));
    } catch (error) {
      await this.undo(done, newFolders);
      throw error;
    }
  }

  /**
   * What is at `rel`, so that a failure can put it back; null when nothing is. Refuses (and so the write does not
   * happen) when that is not a regular file the server can read in full, such as a symbolic link: it could not be
   * put back.
   */
  private async previousOf(rel: string): Promise<Uint8Array | null> {
    const path = join(this.dataDir, rel);
    const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    });
    if (!stat) return null;
    if (!stat.isFile()) throw new Error(`${rel} is not a regular file; refusing to write over what cannot be put back`);
    const read = await readRegularFile(path, stat.size);
    if (read.ok) return read.value;
    if (read.missing) return null;
    throw new Error(`${rel}: ${read.reason}; refusing to write over what cannot be put back`);
  }

  /**
   * Puts back what `done` replaced, the last write first, then removes `newFolders`. A folder still holding a file
   * that could not be put back stays, so that the log names what is left. What stays is whole files: the next scan
   * brings them in like anyone's, and the ERROR says so.
   */
  private async undo(done: { rel: string; previous: Uint8Array | null }[], newFolders: string[]): Promise<void> {
    const left: string[] = [];
    const restored: string[] = [];
    let failure: unknown = null;
    for (const { rel, previous } of [...done].reverse()) {
      try {
        if (previous === null) {
          await this.files.remove(rel);
        } else {
          await this.files.write(rel, previous);
          restored.push(rel);
        }
      } catch (error) {
        left.push(rel);
        failure ??= error;
      }
    }
    for (const folder of newFolders) {
      if (left.some((rel) => rel.startsWith(`${folder}/`))) continue;
      try {
        if (await this.isFolder(folder)) await this.files.remove(folder);
      } catch (error) {
        left.push(folder);
        failure ??= error;
      }
    }
    if (left.length > 0) this.log.error({ event: "local.rollback_failed", paths: left, error: failure });
    // The bytes put back are what SQLite holds (operations bring a file in before they write over it); only the
    // modification time moved. Without the new stamp, the scan reads the file again, which is right but counts it.
    for (const rel of restored) {
      if (!this.stamps.has(rel)) continue;
      const stamp = await this.stampOf(rel).catch(() => null);
      if (stamp) this.stamps.set(rel, stamp);
      else this.stamps.delete(rel);
    }
  }

  private isFolder(rel: string): Promise<boolean> {
    return lstat(join(this.dataDir, rel)).then(
      (s) => s.isDirectory(),
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
        throw error;
      },
    );
  }

  private async stampOf(rel: string): Promise<Stamp> {
    const s = await lstat(join(this.dataDir, rel));
    return { mtimeMs: s.mtimeMs, size: s.size };
  }

  private async mustRefresh(threadId: string, own?: Set<string>): Promise<ThreadState> {
    const [state] = await this.refreshLocked([threadId], own);
    if (!state) throw apiError("THREAD_DELETED", `thread ${threadId} does not exist`);
    return state;
  }

  /** thread.create: the first comment's file, then thread.json, which makes the thread (ADR-025). Returns its ID. */
  createThread(
    input: Pick<ThreadFile, "pagePath" | "anchor" | "pageVersion"> & { body: string; authorName: string },
    at: Date,
  ): Promise<string> {
    return this.locked(async () => {
      const id = Bun.randomUUIDv7("hex", at);
      const commentId = Bun.randomUUIDv7("hex", at);
      const createdAt = at.toISOString();
      await this.writeAll(
        [
          {
            rel: commentFilePath(id, commentId),
            data: commentFileText({ id: commentId, authorName: input.authorName, body: input.body, createdAt }),
          },
          {
            rel: threadFilePath(id),
            data: threadFileText({
              id,
              pagePath: input.pagePath,
              anchor: input.anchor,
              pageVersion: input.pageVersion,
              firstCommentId: commentId,
              createdAt,
            }),
          },
        ],
        [threadDir(id)],
        (own) => this.mustRefresh(id, own),
      );
      return id;
    });
  }

  /** thread.reply: a comment after the thread's latest one, whatever this PC's clock says. Returns its ID. */
  reply(threadId: string, authorName: string, body: string, now: Date): Promise<string> {
    return this.locked(async () => {
      const state = await this.mustRefresh(threadId);
      const at = after(
        now,
        state.comments.map((c) => time(c.createdAt)),
      );
      const id = Bun.randomUUIDv7("hex", at);
      await this.writeAll(
        [
          {
            rel: commentFilePath(threadId, id),
            data: commentFileText({ id, authorName, body, createdAt: at.toISOString() }),
          },
        ],
        [],
        (own) => this.mustRefresh(threadId, own),
      );
      return id;
    });
  }

  /** thread.resolve and reopen: a record after the thread's latest one. A thread already in that state stays as it is. */
  setStatus(threadId: string, status: ThreadStatus, byName: string, now: Date): Promise<void> {
    return this.locked(async () => {
      const state = await this.mustRefresh(threadId);
      if (state.status === status) return;
      const at = after(
        now,
        state.events.map((e) => time(e.at)),
      );
      const id = Bun.randomUUIDv7("hex", at);
      const type = status === "resolved" ? "resolved" : "reopened";
      await this.writeAll(
        [{ rel: eventFilePath(threadId, id), data: eventFileText({ id, type, byName, at: at.toISOString() }) }],
        [],
        (own) => this.mustRefresh(threadId, own),
      );
    });
  }

  /**
   * thread.delete: thread.json first, which unmakes the thread, then the rest and the screenshot (ADR-025). Once
   * thread.json is gone the thread is gone: SQLite drops it even if removing the rest fails, and the first failure is
   * thrown only after both removals were tried. What is left shows in the log as a folder without thread.json or a
   * screenshot of no thread, and deleting again removes it.
   */
  deleteThread(threadId: string): Promise<void> {
    return this.locked(async () => {
      await this.files.remove(threadFilePath(threadId));
      let failure: unknown = null;
      for (const rel of [threadDir(threadId), screenshotPath(threadId)]) {
        try {
          await this.files.remove(rel);
        } catch (error) {
          failure ??= error;
        }
      }
      // Forgotten first: if SQLite fails here, the next scan drops the row and does not count these files as removed.
      this.forget(threadId);
      this.db.delete(t.thread).where(eq(t.thread.id, threadId)).run();
      if (failure !== null) throw failure;
    });
  }

  /** thread.uploadScreenshot: screenshots/<id>.webp, replaced when sent again; a failure puts the old one back. */
  saveScreenshot(threadId: string, bytes: Uint8Array): Promise<void> {
    return this.locked(async () => {
      await this.mustRefresh(threadId);
      await this.writeAll([{ rel: screenshotPath(threadId), data: bytes }], [], (own) =>
        this.mustRefresh(threadId, own),
      );
    });
  }

  /**
   * project.rename. project.json is the source, so it is written first and SQLite follows (ADR-025). The project.json
   * that is there is brought in before it is written over, so that a failure, which puts its bytes back, leaves SQLite
   * holding them.
   */
  rename(name: string, at: Date): Promise<void> {
    return this.locked(async () => {
      const read = await this.readProject();
      if (read.kind === "ok") {
        this.db.transaction((tx) => this.saveProjectNameIfChanged(tx, read.name));
        if (!this.counted.has(projectFilePath) || !sameStamp(this.stamps.get(projectFilePath), read.stamp)) {
          this.pendingFiles += 1;
        }
        this.stamps.set(projectFilePath, read.stamp);
        this.rejected.delete(projectFilePath);
        this.counted.add(projectFilePath);
      }
      await this.writeAll([{ rel: projectFilePath, data: projectFileText(name) }], [], async () => {
        const stamp = await this.stampOf(projectFilePath);
        this.db.transaction((tx) => this.saveProjectName(tx, name, at));
        this.stamps.set(projectFilePath, stamp);
        this.rejected.delete(projectFilePath);
        this.counted.add(projectFilePath);
        this.lastProjectName = name;
      });
    });
  }

  /**
   * transfer.importJson in the local mode: the rules of design-spec 6.5, written as files (02-01, section 6,
   * "インポートで書くファイル"). Plans every file first, so that a file the rules refuse writes nothing.
   */
  importFile(file: ImportFile, ownerName: string, now: Date): Promise<ImportResult> {
    return this.locked(async () => {
      const listing = await this.scanLocked();
      const known = new Set(
        this.db
          .select({ id: t.comment.id })
          .from(t.comment)
          .all()
          .map((row) => row.id),
      );
      // Comment files that did not make it into SQLite still own their names.
      for (const thread of listing.threads.values()) {
        for (const c of thread.comments) known.add(idOfJson(c.rel));
      }

      /** `exists`: the thread has a thread.json; `folder`: its folder was there before this import. */
      type Model = { exists: boolean; folder: boolean; status: ThreadStatus; eventTimes: number[] };
      const models = new Map<string, Model>();
      const modelOf = async (id: string): Promise<Model> => {
        const cached = models.get(id);
        if (cached) return cached;
        const skipped: Skipped[] = [];
        const threadListing = await listThread(this.dataDir, id, skipped);
        for (const entry of skipped) this.warnOnce(entry);
        const read = await this.readThread(id, threadListing, null);
        if (read.unreadable) throw new Error(`thread ${id}: some of its files cannot be read`);
        // A thread.json of any content is never written over (files are written once, ADR-025).
        const exists = await this.pathExists(threadFilePath(id));
        const model = {
          exists,
          folder: threadListing !== null,
          status: statusOf(read.events),
          eventTimes: read.events.map((e) => time(e.at)),
        };
        models.set(id, model);
        return model;
      };

      const writes: Write[] = [];
      const newFolders: string[] = [];
      const touched = new Set<string>();
      const added = new Set<string>();
      const updated = new Set<string>();
      const statusWrite = (id: string, model: Model, status: ThreadStatus) => {
        const at = after(now, model.eventTimes);
        const eventId = Bun.randomUUIDv7("hex", at);
        const type = status === "resolved" ? "resolved" : "reopened";
        writes.push({
          rel: eventFilePath(id, eventId),
          data: eventFileText({ id: eventId, type, byName: ownerName, at: at.toISOString() }),
        });
        model.status = status;
        model.eventTimes.push(at.getTime());
      };

      for (const entry of file.threads) {
        const fresh = freshComments(entry, known, ownerName, now);
        const model = await modelOf(entry.id);
        const comments = fresh.map((c) => ({
          rel: commentFilePath(entry.id, c.id),
          data: commentFileText({ ...c, createdAt: c.createdAt.toISOString() }),
        }));
        if (model.exists) {
          const statusChanged = model.status !== entry.status;
          if (!statusChanged && fresh.length === 0) continue;
          writes.push(...comments);
          if (statusChanged) statusWrite(entry.id, model, entry.status);
          touched.add(entry.id);
          if (!added.has(entry.id)) updated.add(entry.id);
          continue;
        }
        const [first] = fresh;
        if (!first) {
          throw apiError("INVALID_IMPORT_FILE", `thread ${entry.id} is new here but has no comment to create it with`);
        }
        // thread.json goes last, so that a thread never shows before its comments and its state (ADR-025). Records
        // left in a folder without thread.json count: the new thread gets the file's state over them.
        writes.push(...comments);
        if (model.status !== entry.status) statusWrite(entry.id, model, entry.status);
        writes.push({
          rel: threadFilePath(entry.id),
          data: threadFileText({
            id: entry.id,
            pagePath: entry.pagePath,
            anchor: entry.anchor,
            pageVersion: entry.pageVersion ?? null,
            firstCommentId: first.id,
            createdAt: first.createdAt.toISOString(),
          }),
        });
        // A folder someone else made (with files but no thread.json) is not this import's to remove on a failure.
        if (!model.folder) newFolders.push(threadDir(entry.id));
        model.exists = true;
        touched.add(entry.id);
        added.add(entry.id);
      }

      await this.writeAll(writes, newFolders, (own) => this.refreshLocked([...touched].sort(), own));
      return { added: added.size, updated: updated.size };
    });
  }

  private pathExists(rel: string): Promise<boolean> {
    return lstat(join(this.dataDir, rel)).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
        throw error;
      },
    );
  }
}
