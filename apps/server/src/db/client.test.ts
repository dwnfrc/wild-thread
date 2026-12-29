import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { useTestResources } from "../test-support";
import { applyMigrations, type Db, openDatabase, repoMigrationsFolder } from "./client";

const { tempDataDir } = useTestResources();

const tables = [
  "account",
  "agent_key",
  "comment",
  "invite_link",
  "login_code",
  "project",
  "project_url",
  "session",
  "thread",
  "user",
  "verification",
];

function withDb<T>(path: string, use: (db: Db) => T): T {
  const db = openDatabase(path);
  try {
    return use(db);
  } finally {
    db.$client.close();
  }
}

/** Writes a migrations folder in drizzle-kit's layout (meta/_journal.json and <tag>.sql). */
function migrationsFolder(migrations: string[][]): string {
  const dir = join(tempDataDir(), "drizzle");
  mkdirSync(join(dir, "meta"), { recursive: true });
  const entries = migrations.map((statements, idx) => {
    const tag = `000${idx}_test`;
    writeFileSync(join(dir, `${tag}.sql`), statements.join("\n--> statement-breakpoint\n"));
    return { idx, version: "6", when: 1_700_000_000_000 + idx, tag, breakpoints: true };
  });
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify({ version: "7", dialect: "sqlite", entries }));
  return dir;
}

const parentAndChild = [
  "CREATE TABLE `parent` (`id` integer PRIMARY KEY NOT NULL, `name` text NOT NULL);",
  "CREATE TABLE `child` (`id` integer PRIMARY KEY NOT NULL, `parent_id` integer NOT NULL, FOREIGN KEY (`parent_id`) REFERENCES `parent`(`id`) ON UPDATE no action ON DELETE cascade);",
];

// What drizzle-kit generates to change a column in SQLite.
const rebuildParent = [
  "PRAGMA foreign_keys=OFF;",
  "CREATE TABLE `__new_parent` (`id` integer PRIMARY KEY NOT NULL, `name` text NOT NULL, `note` text);",
  "INSERT INTO `__new_parent`(`id`, `name`) SELECT `id`, `name` FROM `parent`;",
  "DROP TABLE `parent`;",
  "ALTER TABLE `__new_parent` RENAME TO `parent`;",
  "PRAGMA foreign_keys=ON;",
];

describe("openDatabase", () => {
  test("WAL と外部キーを有効にして、無いフォルダも作る", () => {
    withDb(join(tempDataDir(), "nested", "wild-thread.sqlite"), (db) => {
      expect(db.$client.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
      expect(db.$client.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    });
  });
});

describe("applyMigrations", () => {
  test("2回当てても壊れず、2回目は何もしない", () => {
    const path = join(tempDataDir(), "wild-thread.sqlite");
    withDb(path, (db) => {
      expect(applyMigrations(db, repoMigrationsFolder)).toBeGreaterThan(0);
      db.$client.exec("INSERT INTO project (id, name, mode) VALUES (1, 'p', 'shared')");
    });
    withDb(path, (db) => {
      expect(applyMigrations(db, repoMigrationsFolder)).toBe(0);
      const names = (
        db.$client
          .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name")
          .all() as { name: string }[]
      ).map((r) => r.name);
      expect(names).toEqual(["__drizzle_migrations", ...tables].sort());
      expect(db.$client.query("SELECT name FROM project").all()).toEqual([{ name: "p" }]);
      expect(db.$client.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
      expect(db.$client.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    });
  });

  test("親の表を作り直すマイグレーションで、子の行を消さない", () => {
    const path = join(tempDataDir(), "wild-thread.sqlite");
    withDb(path, (db) => {
      applyMigrations(db, migrationsFolder([parentAndChild]));
      db.$client.exec(
        "INSERT INTO parent (id, name) VALUES (1, 'a'); INSERT INTO child (id, parent_id) VALUES (10, 1);",
      );
    });
    withDb(path, (db) => {
      expect(applyMigrations(db, migrationsFolder([parentAndChild, rebuildParent]))).toBe(1);
      expect(db.$client.query("SELECT id, parent_id FROM child").all()).toEqual([{ id: 10, parent_id: 1 }]);
      expect(db.$client.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    });
  });

  test("公開中の 0000 だけのデータに残りを当てても、コメントは変わらず、エージェントのキーは空になる", () => {
    const first = join(tempDataDir(), "drizzle");
    mkdirSync(join(first, "meta"), { recursive: true });
    const journal = JSON.parse(readFileSync(join(repoMigrationsFolder, "meta", "_journal.json"), "utf8"));
    const [initial] = journal.entries;
    copyFileSync(join(repoMigrationsFolder, `${initial.tag}.sql`), join(first, `${initial.tag}.sql`));
    writeFileSync(join(first, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: [initial] }));

    const path = join(tempDataDir(), "wild-thread.sqlite");
    const before = withDb(path, (db) => {
      expect(applyMigrations(db, first)).toBe(1);
      db.$client.exec(`
        INSERT INTO project (id, name, mode) VALUES (1, 'p', 'shared');
        INSERT INTO thread (id, project_id, page_path, first_comment_id, anchor_kind, anchor_selector, anchor_text)
          VALUES ('t1', 1, '/', 'c1', 'element', '#a', 'x');
        INSERT INTO comment (id, thread_id, author_name, body) VALUES ('c1', 't1', '加藤', '一つ目'), ('c2', 't1', '佐藤', '返信');
      `);
      return db.$client.query("SELECT * FROM comment ORDER BY id").all() as object[];
    });
    expect(before).toHaveLength(2);
    withDb(path, (db) => {
      expect(applyMigrations(db, repoMigrationsFolder)).toBe(journal.entries.length - 1);
      expect(db.$client.query("SELECT * FROM comment ORDER BY id").all()).toEqual(
        before.map((row) => ({ ...row, agent_key_id: null })),
      );
      expect(db.$client.query("PRAGMA foreign_key_check").all()).toEqual([]);
    });
  });

  test("外部キーを壊すマイグレーションは、全部を戻して失敗する", () => {
    const path = join(tempDataDir(), "wild-thread.sqlite");
    const orphan = ["INSERT INTO `child` (`id`, `parent_id`) VALUES (11, 99);"];
    withDb(path, (db) => {
      expect(() => applyMigrations(db, migrationsFolder([parentAndChild, orphan]))).toThrow("foreign keys");
      expect(db.$client.query("SELECT name FROM sqlite_master WHERE name = 'child'").get()).toBeNull();
      expect(db.$client.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    });
  });

  test("新しい DB を複数のプロセスが同時に開いて当てても、どれも通る", async () => {
    // drizzle's own migrator failed this in about one round in four; several rounds make a regression show up.
    for (let round = 0; round < 5; round += 1) {
      const dataDir = tempDataDir();
      const procs = Array.from({ length: 4 }, () =>
        Bun.spawn(["bun", join(import.meta.dir, "migrate.ts")], {
          env: { ...process.env, DATA_DIR: dataDir, WILD_THREAD_MODE: "shared", LOG_LEVEL: "error" },
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      const codes = await Promise.all(procs.map((p) => p.exited));
      const errors = await Promise.all(procs.map((p) => new Response(p.stderr).text()));
      expect({ round, codes, errors }).toEqual({ round, codes: [0, 0, 0, 0], errors: ["", "", "", ""] });
      withDb(join(dataDir, "wild-thread.sqlite"), (db) => {
        expect(applyMigrations(db, repoMigrationsFolder)).toBe(0);
      });
    }
  });
});
