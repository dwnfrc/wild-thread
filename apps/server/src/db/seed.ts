// `make db-seed` and `make db-seed-local`: rebuild the database of WILD_THREAD_MODE and DATA_DIR and fill it with the
// demo data. With --if-missing (used by `make setup`), a database that has a project is left alone, so that rerunning
// the setup to reinstall dependencies keeps the data.
import { randomBytes } from "node:crypto";
import { generateRandomString, hashPassword } from "better-auth/crypto";
import { databasePath, loadConfig, type Mode, parsePort } from "../config";
import { createLogger } from "../log";
import { applyMigrations, type Db, openDatabase, repoMigrationsFolder } from "./client";
import {
  type DemoPerson,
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

/** The local owner has no password and this address (docs/02-01_system-design-doc.md, section 6). */
export const localOwnerEmail = "owner@local.invalid";

export type SeedOptions = {
  mode: Mode;
  /** Password of every demo user in the shared mode (SEED_PASSWORD). */
  password: string;
  /** Origin of fixtures/host-site, added to the site URLs in development. */
  hostSiteUrl: string;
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

// Same shape as the IDs Better Auth generates (ADR-022 keeps the library's IDs).
const betterAuthId = () => generateRandomString(32, "a-z", "A-Z", "0-9");
const at = (iso: string) => new Date(iso);

type DemoUserRow = {
  key: DemoPerson;
  row: typeof t.user.$inferInsert & { id: string; createdAt: Date };
  passwordHash: string | null;
};

async function demoUserRows(options: SeedOptions): Promise<DemoUserRow[]> {
  const shared = options.mode === "shared";
  const people = (Object.entries(demoUsers) as [DemoPerson, DemoUser][]).filter(
    ([, u]) => shared || u.role === "owner",
  );
  return Promise.all(
    people.map(async ([key, u]) => ({
      key,
      row: {
        id: betterAuthId(),
        name: u.name,
        email: shared ? u.email : localOwnerEmail,
        role: u.role,
        createdAt: at(u.createdAt),
        updatedAt: at(u.createdAt),
      },
      // Hashed the way Better Auth's email and password sign-up does, so that sign-in verifies it.
      passwordHash: shared ? await hashPassword(options.password) : null,
    })),
  );
}

/** Expects a migrated, empty database. */
export async function seedDemoData(db: Db, options: SeedOptions): Promise<void> {
  insertDemoData(db, options, await demoUserRows(options));
}

/**
 * Drops everything, migrates and inserts the demo data. Passwords are hashed first, so the slow step that needs the
 * library cannot fail after the old data is gone.
 */
export async function rebuildWithDemoData(db: Db, options: SeedOptions): Promise<void> {
  const users = await demoUserRows(options);
  resetDatabase(db);
  applyMigrations(db, repoMigrationsFolder);
  insertDemoData(db, options, users);
}

/** Whether the database holds a project, set up or seeded. Inserts are one transaction, so a project means a full seed. */
export function hasProject(db: Db): boolean {
  const table = db.$client.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project'").get();
  return table !== null && db.$client.query("SELECT 1 FROM project LIMIT 1").get() !== null;
}

function insertDemoData(db: Db, options: SeedOptions, users: DemoUserRow[]): void {
  const shared = options.mode === "shared";
  // In the local mode, rows carry names only, even the owner's own (ADR-025).
  const ids = new Map(users.map((u) => [u.key, u.row.id]));
  const userId = (person: DemoPerson) => (shared ? (ids.get(person) ?? null) : null);

  db.transaction((tx) => {
    tx.insert(t.project)
      .values({
        id: 1,
        name: demoProjectName,
        mode: options.mode,
        createdAt: at(demoCreatedAt),
        updatedAt: at(demoCreatedAt),
      })
      .run();

    // A Set, because HOST_SITE_PORT may be one of the demo ports.
    for (const url of new Set([...(shared ? demoSiteUrls : demoLocalSiteUrls), options.hostSiteUrl])) {
      tx.insert(t.projectUrl)
        .values({ projectId: 1, url, createdAt: at(demoCreatedAt) })
        .run();
    }

    for (const u of users) {
      tx.insert(t.user).values(u.row).run();
      if (u.passwordHash === null) continue;
      tx.insert(t.account)
        .values({
          id: betterAuthId(),
          userId: u.row.id,
          accountId: u.row.id,
          providerId: "credential",
          password: u.passwordHash,
          createdAt: u.row.createdAt,
          updatedAt: u.row.createdAt,
        })
        .run();
    }

    if (shared) {
      for (const role of ["member", "guest"] as const) {
        tx.insert(t.inviteLink)
          .values({ projectId: 1, role, token: randomBytes(32).toString("base64url"), createdAt: at(demoCreatedAt) })
          .run();
      }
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
          createdAt: at(first.at),
          updatedAt: new Date(lastActivity),
        })
        .run();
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
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--if-missing");
  if (unknown.length > 0) throw new Error(`unknown arguments: ${unknown.join(" ")}`);

  const config = loadConfig();
  const log = createLogger(config.logLevel);
  const hostSitePort = parsePort("HOST_SITE_PORT", process.env.HOST_SITE_PORT, 4320);
  const path = databasePath(config);
  // A database without a project is one the dev server or Drizzle Studio created, or a seed that did not finish.
  const db = openDatabase(path);
  try {
    if (args.includes("--if-missing") && hasProject(db)) {
      log.info({ event: "db.seed_skipped", reason: "database has a project", path });
    } else {
      await rebuildWithDemoData(db, {
        mode: config.mode,
        password: process.env.SEED_PASSWORD || "wild-thread-demo",
        hostSiteUrl: `http://localhost:${hostSitePort}`,
      });
      log.info({ event: "db.seeded", mode: config.mode, path });
    }
  } finally {
    db.$client.close();
  }
}
