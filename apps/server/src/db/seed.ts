// `make db-seed` and `make db-seed-local`: rebuild the data of WILD_THREAD_MODE and DATA_DIR and fill it with the
// demo data. The local mode's demo threads are comment files (ADR-025), which the working SQLite then reads. With
// --if-missing (used by `make setup`), data that is there is left alone, so that rerunning the setup to reinstall
// dependencies keeps it: a database that has a project, or in the local mode, the comment files, which are the
// repository's data whatever the working SQLite holds (it is empty after .local/ is removed or the repository cloned).
import { randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { localOwnerEmail, newUserId } from "../auth/users";
import { databasePath, loadConfig, type Mode, parsePort } from "../config";
import {
  assertDataDirMatchesMode,
  commentFilePath,
  commentFileText,
  ensureGitignore,
  eventFilePath,
  eventFileText,
  projectFilePath,
  projectFileText,
  screenshotsDir,
  threadFilePath,
  threadFileText,
  threadsDir,
  writeFileAtomic,
} from "../local/files";
import { LocalSync } from "../local/sync";
import { createLogger, type Logger } from "../log";
import { screenshotPath } from "../screenshots";
import { applyMigrations, type Db, openDatabase, repoMigrationsFolder } from "./client";
import {
  type DemoPerson,
  type DemoThread,
  type DemoUser,
  demoAnchorCheckedAt,
  demoCreatedAt,
  demoLocalSiteUrls,
  demoProjectName,
  demoSiteUrls,
  demoThreads,
  demoUsers,
} from "./demo-data";
import * as t from "./schema";

/**
 * The screenshot of the comment on 「年額なら2か月分お得」: fixtures/host-site's /pricing with that text put back,
 * captured by overlay.js itself when a comment was posted there (ADR-011), so it looks as a real one does.
 */
const demoScreenshotFile = fileURLToPath(new URL("./demo-screenshot.webp", import.meta.url));

/** The shared mode's demo data; the local mode's is seedLocalDemoData. */
export type SeedOptions = {
  /** Password of every demo user (SEED_PASSWORD). */
  password: string;
  /** Origin of fixtures/host-site, added to the site URLs in development. */
  hostSiteUrl: string;
  /** DATA_DIR, where the demo screenshot is written; without it the demo threads have no screenshot. */
  dataDir?: string;
};

/** Drops every table, including drizzle's migration log, in place. A running dev server keeps its connection and sees the new data. */
export function resetDatabase(db: Db): void {
  const client = db.$client;
  const tables = client
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")
    .all() as { name: string }[];
  // Dropping a parent table with foreign keys on would first delete its rows and check every child.
  client.exec("PRAGMA foreign_keys = OFF");
  try {
    client.transaction(() => {
      for (const { name } of tables) client.exec(`DROP TABLE "${name.replaceAll('"', '""')}"`);
    })();
  } finally {
    client.exec("PRAGMA foreign_keys = ON");
  }
}

const at = (iso: string) => new Date(iso);

type DemoUserRow = {
  key: DemoPerson;
  row: typeof t.user.$inferInsert & { id: string; createdAt: Date };
  passwordHash: string | null;
};

/** All three demo users with their password; the local mode has the owner alone, with no password (ADR-024). */
async function demoUserRows(mode: Mode, password: string | null): Promise<DemoUserRow[]> {
  const shared = mode === "shared";
  const people = (Object.entries(demoUsers) as [DemoPerson, DemoUser][]).filter(
    ([, u]) => shared || u.role === "owner",
  );
  return Promise.all(
    people.map(async ([key, u]) => ({
      key,
      row: {
        id: newUserId(),
        name: u.name,
        email: shared ? u.email : localOwnerEmail,
        role: u.role,
        createdAt: at(u.createdAt),
        updatedAt: at(u.createdAt),
      },
      // Hashed the way Better Auth's email and password sign-up does, so that sign-in verifies it.
      passwordHash: shared && password !== null ? await hashPassword(password) : null,
    })),
  );
}

/** The shared mode's demo data. Expects a migrated, empty database. */
export async function seedDemoData(db: Db, options: SeedOptions): Promise<void> {
  const threads = insertDemoData(db, options, await demoUserRows("shared", options.password));
  if (options.dataDir) await writeDemoScreenshots(options.dataDir, threads);
}

/** Copies the demo screenshot for the threads that have one (DATA_DIR/screenshots/<id>.webp in both modes). */
async function writeDemoScreenshots(dataDir: string, threads: { id: string; demo: DemoThread }[]): Promise<void> {
  const bytes = new Uint8Array(await Bun.file(demoScreenshotFile).arrayBuffer());
  for (const { id, demo } of threads) {
    if (demo.screenshot) await writeFileAtomic(join(dataDir, screenshotPath(id)), bytes);
  }
}

/**
 * Drops everything, migrates and inserts the demo data. Passwords are hashed first, so the slow step that needs the
 * library cannot fail after the old data is gone.
 */
export async function rebuildWithDemoData(db: Db, options: SeedOptions): Promise<void> {
  const users = await demoUserRows("shared", options.password);
  resetDatabase(db);
  applyMigrations(db, repoMigrationsFolder);
  const threads = insertDemoData(db, options, users);
  if (options.dataDir) {
    // Screenshots left by the data that was just dropped belong to no thread now.
    await rm(join(options.dataDir, "screenshots"), { recursive: true, force: true });
    await writeDemoScreenshots(options.dataDir, threads);
  }
}

/** Times the files carry, in the form the server writes. */
const iso = (value: string) => new Date(value).toISOString();

/** Writes the demo threads as comment files (design-spec 8): as this PC's owner (加藤) and others' files would be. */
async function writeDemoFiles(dataDir: string): Promise<{ id: string; demo: DemoThread }[]> {
  const written: { id: string; demo: DemoThread }[] = [];
  for (const d of demoThreads) {
    const [first, ...replies] = d.comments.map((c) => ({ ...c, id: Bun.randomUUIDv7("hex", at(c.at)) }));
    if (!first) throw new Error(`demo thread on ${d.pagePath} has no comments`);
    const id = Bun.randomUUIDv7("hex", at(first.at));
    for (const c of [first, ...replies]) {
      await writeFileAtomic(
        join(dataDir, commentFilePath(id, c.id)),
        commentFileText({ id: c.id, authorName: demoUsers[c.by].name, body: c.body, createdAt: iso(c.at) }),
      );
    }
    if (d.resolved) {
      const eventId = Bun.randomUUIDv7("hex", at(d.resolved.at));
      await writeFileAtomic(
        join(dataDir, eventFilePath(id, eventId)),
        eventFileText({ id: eventId, type: "resolved", byName: demoUsers[d.resolved.by].name, at: iso(d.resolved.at) }),
      );
    }
    if (d.screenshot) {
      await writeFileAtomic(
        join(dataDir, screenshotPath(id)),
        new Uint8Array(await Bun.file(demoScreenshotFile).arrayBuffer()),
      );
    }
    // thread.json last, as the server writes a thread (ADR-025).
    await writeFileAtomic(
      join(dataDir, threadFilePath(id)),
      threadFileText({
        id,
        pagePath: d.pagePath,
        anchor: { version: 1, ...d.anchor },
        pageVersion: null,
        firstCommentId: first.id,
        createdAt: iso(first.at),
      }),
    );
    written.push({ id, demo: d });
  }
  return written;
}

/**
 * The local mode's demo data (design-spec 8): replaces the comment files in DATA_DIR with the demo threads, sets up
 * this PC's owner (加藤) and the site URLs in the working SQLite, and reads the files into it. Expects a migrated,
 * empty database.
 */
export async function seedLocalDemoData(db: Db, dataDir: string, hostSiteUrl: string, log: Logger): Promise<void> {
  for (const rel of [threadsDir, screenshotsDir, projectFilePath]) {
    await rm(join(dataDir, rel), { recursive: true, force: true });
  }
  await ensureGitignore(dataDir);
  await writeFileAtomic(join(dataDir, projectFilePath), projectFileText(demoProjectName));
  const threads = await writeDemoFiles(dataDir);

  const [owner] = await demoUserRows("local", null);
  if (!owner) throw new Error("the demo data has no owner");
  db.transaction((tx) => {
    tx.insert(t.project)
      .values({
        id: 1,
        name: demoProjectName,
        mode: "local",
        createdAt: at(demoCreatedAt),
        updatedAt: at(demoCreatedAt),
      })
      .run();
    for (const url of new Set([...demoLocalSiteUrls, hostSiteUrl])) {
      tx.insert(t.projectUrl)
        .values({ projectId: 1, url, createdAt: at(demoCreatedAt) })
        .run();
    }
    tx.insert(t.user).values(owner.row).run();
  });

  await new LocalSync({ db, log, dataDir }).scan();
  // Where the anchors were found is this PC's own record, kept in SQLite only (ADR-025).
  db.transaction((tx) => {
    for (const { id, demo } of threads) {
      tx.update(t.thread)
        .set({
          anchorStatus: demo.anchorStatus,
          anchorCheckedAt: at(demoAnchorCheckedAt),
          lostAt: demo.lostAt ? at(demo.lostAt) : null,
        })
        .where(eq(t.thread.id, id))
        .run();
    }
  });
}

/** `make db-seed-local`: rebuilds the working SQLite in place and the comment files from the demo data. */
export async function rebuildLocalWithDemoData(db: Db, dataDir: string, hostSiteUrl: string, log: Logger) {
  resetDatabase(db);
  applyMigrations(db, repoMigrationsFolder);
  await seedLocalDemoData(db, dataDir, hostSiteUrl, log);
}

/** Whether DATA_DIR holds the local mode's comment files. */
function hasLocalFiles(dataDir: string): boolean {
  return [projectFilePath, threadsDir].some((name) => lstatSync(join(dataDir, name), { throwIfNoEntry: false }));
}

/** Whether the database holds a project, set up or seeded. Inserts are one transaction, so a project means a full seed. */
export function hasProject(db: Db): boolean {
  const table = db.$client.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project'").get();
  return table !== null && db.$client.query("SELECT 1 FROM project LIMIT 1").get() !== null;
}

/** The shared mode's demo data: three accounts, invite links, and the threads with their authors' accounts. */
function insertDemoData(db: Db, options: SeedOptions, users: DemoUserRow[]): { id: string; demo: DemoThread }[] {
  const ids = new Map(users.map((u) => [u.key, u.row.id]));
  const userId = (person: DemoPerson) => ids.get(person) ?? null;
  const written: { id: string; demo: DemoThread }[] = [];

  db.transaction((tx) => {
    tx.insert(t.project)
      .values({
        id: 1,
        name: demoProjectName,
        mode: "shared",
        createdAt: at(demoCreatedAt),
        updatedAt: at(demoCreatedAt),
      })
      .run();

    // A Set, because HOST_SITE_PORT may be one of the demo ports.
    for (const url of new Set([...demoSiteUrls, options.hostSiteUrl])) {
      tx.insert(t.projectUrl)
        .values({ projectId: 1, url, createdAt: at(demoCreatedAt) })
        .run();
    }

    for (const u of users) {
      tx.insert(t.user).values(u.row).run();
      if (u.passwordHash === null) continue;
      tx.insert(t.account)
        .values({
          id: newUserId(),
          userId: u.row.id,
          accountId: u.row.id,
          providerId: "credential",
          password: u.passwordHash,
          createdAt: u.row.createdAt,
          updatedAt: u.row.createdAt,
        })
        .run();
    }

    for (const role of ["member", "guest"] as const) {
      tx.insert(t.inviteLink)
        .values({ projectId: 1, role, token: randomBytes(32).toString("base64url"), createdAt: at(demoCreatedAt) })
        .run();
    }

    for (const d of demoThreads) {
      const [first, ...replies] = d.comments.map((c) => ({ ...c, id: Bun.randomUUIDv7("hex", at(c.at)) }));
      if (!first) throw new Error(`demo thread on ${d.pagePath} has no comments`);
      const comments = [first, ...replies];
      const lastActivity = Math.max(
        ...comments.map((c) => at(c.at).getTime()),
        d.resolved ? at(d.resolved.at).getTime() : 0,
      );
      const threadId = Bun.randomUUIDv7("hex", at(first.at));
      tx.insert(t.thread)
        .values({
          id: threadId,
          projectId: 1,
          pagePath: d.pagePath,
          anchorVersion: 1,
          firstCommentId: first.id,
          anchorKind: d.anchor.kind,
          anchorSelector: d.anchor.selector,
          anchorText: d.anchor.text,
          anchorPrefix: d.anchor.prefix,
          anchorSuffix: d.anchor.suffix,
          status: d.resolved ? "resolved" : "open",
          resolvedBy: d.resolved ? userId(d.resolved.by) : null,
          resolvedByName: d.resolved ? demoUsers[d.resolved.by].name : null,
          resolvedAt: d.resolved ? at(d.resolved.at) : null,
          anchorStatus: d.anchorStatus,
          anchorCheckedAt: at(demoAnchorCheckedAt),
          lostAt: d.lostAt ? at(d.lostAt) : null,
          createdBy: userId(first.by),
          screenshotPath: d.screenshot && options.dataDir ? screenshotPath(threadId) : null,
          createdAt: at(first.at),
          updatedAt: new Date(lastActivity),
        })
        .run();
      written.push({ id: threadId, demo: d });
      for (const c of comments) {
        tx.insert(t.comment)
          .values({
            id: c.id,
            threadId,
            userId: userId(c.by),
            authorName: demoUsers[c.by].name,
            body: c.body,
            createdAt: at(c.at),
          })
          .run();
      }
    }
  });
  return written;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--if-missing");
  if (unknown.length > 0) throw new Error(`unknown arguments: ${unknown.join(" ")}`);

  const config = loadConfig();
  const log = createLogger(config.logLevel);
  const hostSitePort = parsePort("HOST_SITE_PORT", process.env.HOST_SITE_PORT, 4320);
  const hostSiteUrl = `http://localhost:${hostSitePort}`;
  // Like the server's start-up: a shared seed must not land in a repository's .wild-thread, nor a local one in data/.
  // The local .gitignore comes before the working SQLite, so that git never offers .local/ for a commit (ADR-025).
  assertDataDirMatchesMode(config);
  if (config.mode === "local") await ensureGitignore(config.dataDir);
  const path = databasePath(config);
  // A database without a project is one the dev server or Drizzle Studio created, or a seed that did not finish.
  const db = openDatabase(path);
  try {
    const kept = !args.includes("--if-missing")
      ? null
      : hasProject(db)
        ? "database has a project"
        : config.mode === "local" && hasLocalFiles(config.dataDir)
          ? "DATA_DIR has comment files"
          : null;
    if (kept) {
      log.info({ event: "db.seed_skipped", reason: kept, path });
    } else {
      if (config.mode === "local") {
        await rebuildLocalWithDemoData(db, config.dataDir, hostSiteUrl, log);
      } else {
        await rebuildWithDemoData(db, {
          password: process.env.SEED_PASSWORD || "wild-thread-demo",
          hostSiteUrl,
          dataDir: config.dataDir,
        });
      }
      log.info({ event: "db.seeded", mode: config.mode, path });
    }
  } finally {
    db.$client.close();
  }
}
