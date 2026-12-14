import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { verifyPassword } from "better-auth/crypto";
import { asc, desc, eq } from "drizzle-orm";
import { localOwnerEmail } from "../auth/users";
import { databasePath } from "../config";
import { memoryLogger, useTestResources } from "../test-support";
import { applyMigrations, type Db, openDatabase, repoMigrationsFolder } from "./client";
import * as t from "./schema";
import { hasProject, resetDatabase, seedDemoData, seedLocalDemoData } from "./seed";

const { migratedDb, tempDataDir } = useTestResources();

const password = "test-seed-password";
const hostSiteUrl = "http://localhost:4320";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function seeded(): Promise<Db> {
  const db = migratedDb(join(tempDataDir(), "wild-thread.sqlite"));
  await seedDemoData(db, { password, hostSiteUrl });
  return db;
}

function count(db: Db, table: string): number {
  return (db.$client.query(`SELECT count(*) AS n FROM "${table}"`).get() as { n: number }).n;
}

describe("共有のデモデータ（design-spec 8章）", () => {
  test("件数", async () => {
    const db = await seeded();
    expect(count(db, "project")).toBe(1);
    expect(count(db, "project_url")).toBe(4);
    expect(count(db, "user")).toBe(3);
    expect(count(db, "account")).toBe(3);
    expect(count(db, "invite_link")).toBe(2);
    expect(count(db, "thread")).toBe(6);
    expect(count(db, "comment")).toBe(11);
    expect(count(db, "session")).toBe(0);
    expect(db.$client.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  test("プロジェクト、サイトの URL（開発の架空の対象ページを含む）、招待リンク", async () => {
    const db = await seeded();
    expect(db.select({ name: t.project.name, mode: t.project.mode }).from(t.project).all()).toEqual([
      { name: "サイトリニューアル", mode: "shared" },
    ]);
    expect(
      db
        .select({ url: t.projectUrl.url })
        .from(t.projectUrl)
        .orderBy(asc(t.projectUrl.id))
        .all()
        .map((r) => r.url),
    ).toEqual(["http://localhost:5173", "https://staging.example.com", "https://*-myteam.vercel.app", hostSiteUrl]);
    const invites = db.select().from(t.inviteLink).all();
    expect(invites.map((i) => i.role).sort()).toEqual(["guest", "member"]);
    for (const i of invites) {
      expect(i.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(i.revokedAt).toBeNull();
    }
  });

  test("ユーザーは Better Auth の形で、SEED_PASSWORD でログインできるハッシュを持つ", async () => {
    const db = await seeded();
    const users = db.select().from(t.user).orderBy(asc(t.user.createdAt)).all();
    expect(users.map((u) => [u.name, u.email, u.role])).toEqual([
      ["加藤", "kato@example.com", "owner"],
      ["佐藤", "sato@example.com", "member"],
      ["田中", "tanaka@client.example.jp", "guest"],
    ]);
    for (const u of users) {
      expect(u.id).toMatch(/^[A-Za-z0-9]{32}$/);
      expect(u.removedAt).toBeNull();
      const [account] = db.select().from(t.account).where(eq(t.account.userId, u.id)).all();
      expect(account?.providerId).toBe("credential");
      expect(account?.accountId).toBe(u.id);
      expect(await verifyPassword({ hash: account?.password ?? "", password })).toBe(true);
      expect(await verifyPassword({ hash: account?.password ?? "", password: "wrong-password" })).toBe(false);
    }
  });

  test("スレッドの状態、位置、最初のコメント、書いた人", async () => {
    const db = await seeded();
    const users = new Map(
      db
        .select()
        .from(t.user)
        .all()
        .map((u) => [u.id, u.name]),
    );
    const threads = db.select().from(t.thread).orderBy(desc(t.thread.updatedAt)).all();

    // Ordered by updatedAt, the list comes out as in the mock (docs/mocks/comment-list.html).
    expect(threads.map((th) => [th.pagePath, th.anchorText.slice(0, 8), th.status, th.anchorStatus])).toEqual([
      ["/pricing", "申し込みはこちら", "open", "found"],
      ["/pricing", "フリースタンダー", "open", "found"],
      ["/pricing", "年額なら2か月分", "open", "lost"],
      ["/", "チームのメモを、", "open", "found"],
      ["/", "3つの特長", "resolved", "found"],
      ["/", "利用規約", "resolved", "lost"],
    ]);

    for (const th of threads) {
      expect(th.id).toMatch(uuid);
      expect(th.anchorVersion).toBe(1);
      expect(th.screenshotPath).toBeNull();
      expect(th.lostAt !== null).toBe(th.anchorStatus === "lost");
      expect(th.resolvedAt !== null).toBe(th.status === "resolved");
      expect(th.resolvedBy !== null).toBe(th.status === "resolved");
      if (th.resolvedBy) expect(th.resolvedByName).toBe(users.get(th.resolvedBy) ?? "");
      if (th.anchorKind === "text") {
        expect(th.anchorPrefix).not.toBeNull();
        expect(th.anchorSuffix).not.toBeNull();
      }

      const comments = db
        .select()
        .from(t.comment)
        .where(eq(t.comment.threadId, th.id))
        .orderBy(asc(t.comment.createdAt))
        .all();
      expect(comments[0]?.id).toBe(th.firstCommentId);
      expect(th.createdBy).toBe(comments[0]?.userId ?? "");
      expect(th.createdAt).toEqual(comments[0]?.createdAt ?? new Date(0));
      for (const c of comments) {
        expect(c.id).toMatch(uuid);
        expect(c.authorName).toBe(users.get(c.userId ?? "") ?? "");
      }
      const last = Math.max(...comments.map((c) => c.createdAt.getTime()), th.resolvedAt?.getTime() ?? 0);
      expect(th.updatedAt.getTime()).toBe(last);
    }

    const lost = threads.find((th) => th.anchorText === "年額なら2か月分お得");
    expect(
      db
        .select({ name: t.comment.authorName, body: t.comment.body })
        .from(t.comment)
        .where(eq(t.comment.threadId, lost?.id ?? ""))
        .orderBy(asc(t.comment.createdAt))
        .all(),
    ).toEqual([
      { name: "田中", body: "割引は2か月分ではなく1か月分です" },
      { name: "佐藤", body: "確認します" },
      { name: "加藤", body: "次の更新で直します" },
    ]);
  });
});

describe("開発の架空の対象ページの URL", () => {
  test("デモのサイトの URL と同じなら、二重に足さない", async () => {
    const db = migratedDb(join(tempDataDir(), "wild-thread.sqlite"));
    await seedDemoData(db, { password, hostSiteUrl: "http://localhost:5173" });
    expect(count(db, "project_url")).toBe(3);
  });
});

describe("デモのスクリーンショット", () => {
  const shotOf = (db: Db) =>
    db
      .select({ id: t.thread.id, path: t.thread.screenshotPath, text: t.thread.anchorText })
      .from(t.thread)
      .all()
      .filter((row) => row.path !== null);

  test("共有：対象が見つからない「年額なら2か月分お得」だけに、DATA_DIR の screenshots/ のファイルを付ける", async () => {
    const dataDir = tempDataDir();
    const db = migratedDb(join(dataDir, "wild-thread.sqlite"));
    await seedDemoData(db, { password, hostSiteUrl, dataDir });
    const shots = shotOf(db);
    expect(shots.map((s) => s.text)).toEqual(["年額なら2か月分お得"]);
    const file = readFileSync(join(dataDir, `screenshots/${shots[0]?.id}.webp`));
    expect(file.subarray(0, 4).toString()).toBe("RIFF");
    expect(file.subarray(8, 12).toString()).toBe("WEBP");
  });

  test("共有：DATA_DIR を渡さなければ、スクリーンショットなし", async () => {
    expect(shotOf(await seeded())).toEqual([]);
  });

  test("ローカル：同じスレッドのスクリーンショットをファイルで置き、作業用の SQLite も読む", async () => {
    const dataDir = tempDataDir();
    const db = migratedDb(databasePath({ mode: "local", dataDir }));
    await seedLocalDemoData(db, dataDir, hostSiteUrl, memoryLogger("error").log);
    const shots = shotOf(db);
    expect(shots.map((s) => s.text)).toEqual(["年額なら2か月分お得"]);
    expect(readdirSync(join(dataDir, "screenshots"))).toEqual([`${shots[0]?.id}.webp`]);
  });
});

describe("ローカルのデモデータ（コメントのファイル）", () => {
  test("同じスレッドをファイルに書き、作業用の SQLite はそれを読む。位置の復元の結果は SQLite にだけ置く", async () => {
    const dataDir = tempDataDir();
    const db = migratedDb(databasePath({ mode: "local", dataDir }));
    await seedLocalDemoData(db, dataDir, hostSiteUrl, memoryLogger("error").log);
    expect(JSON.parse(readFileSync(join(dataDir, "project.json"), "utf8"))).toEqual({
      format: "wild-thread/v1",
      name: "サイトリニューアル",
    });
    expect(readFileSync(join(dataDir, ".gitignore"), "utf8")).toBe(".local/\n*.tmp\n");
    const threads = readdirSync(join(dataDir, "threads"));
    expect(threads).toHaveLength(6);
    const filesIn = (sub: string) =>
      threads.flatMap((id) => {
        const dir = join(dataDir, "threads", id, sub);
        return existsSync(dir) ? readdirSync(dir) : [];
      });
    expect(filesIn("comments")).toHaveLength(11);
    expect(filesIn("events")).toHaveLength(2);
    expect(threads.every((id) => existsSync(join(dataDir, "threads", id, "thread.json")))).toBe(true);
    expect(
      db.$client
        .query("SELECT status, anchor_status AS anchor, lost_at IS NOT NULL AS lost FROM thread ORDER BY created_at")
        .all(),
    ).toEqual([
      { status: "resolved", anchor: "lost", lost: 1 },
      { status: "resolved", anchor: "found", lost: 0 },
      { status: "open", anchor: "lost", lost: 1 },
      { status: "open", anchor: "found", lost: 0 },
      { status: "open", anchor: "found", lost: 0 },
      { status: "open", anchor: "found", lost: 0 },
    ]);

    expect(db.select({ mode: t.project.mode }).from(t.project).all()).toEqual([{ mode: "local" }]);
    expect(db.select({ name: t.user.name, email: t.user.email, role: t.user.role }).from(t.user).all()).toEqual([
      { name: "加藤", email: localOwnerEmail, role: "owner" },
    ]);
    expect(count(db, "account")).toBe(0);
    expect(count(db, "invite_link")).toBe(0);
    expect(
      db
        .select({ url: t.projectUrl.url })
        .from(t.projectUrl)
        .all()
        .map((r) => r.url)
        .sort(),
    ).toEqual([hostSiteUrl, "http://localhost:5173"].sort());
    expect(count(db, "thread")).toBe(6);
    expect(count(db, "comment")).toBe(11);
    expect(
      db.$client
        .query(
          "SELECT count(*) AS n FROM thread WHERE created_by IS NOT NULL OR resolved_by IS NOT NULL OR (status = 'resolved' AND resolved_by_name IS NULL)",
        )
        .get(),
    ).toEqual({ n: 0 });
    expect(db.$client.query("SELECT count(*) AS n FROM comment WHERE user_id IS NOT NULL").get()).toEqual({ n: 0 });
    expect(
      db.$client
        .query("SELECT DISTINCT author_name AS name FROM comment ORDER BY name")
        .all()
        .map((r) => (r as { name: string }).name)
        .sort(),
    ).toEqual(["佐藤", "加藤", "田中"].sort());
  });
});

describe("resetDatabase", () => {
  test("作り直すと同じ件数になり、連番も1から振り直す", async () => {
    const db = await seeded();
    resetDatabase(db);
    expect(
      db.$client.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sqlite_sequence'").all(),
    ).toEqual([]);
    applyMigrations(db, repoMigrationsFolder);
    await seedDemoData(db, { password, hostSiteUrl });
    expect(count(db, "thread")).toBe(6);
    expect(count(db, "user")).toBe(3);
    expect(db.select({ id: t.projectUrl.id }).from(t.projectUrl).orderBy(asc(t.projectUrl.id)).all()).toEqual([
      { id: 1 },
      { id: 2 },
      { id: 3 },
      { id: 4 },
    ]);
  });
});

describe("seed.ts（make db-seed、make setup）", () => {
  function run(dataDir: string, mode: "shared" | "local", ...args: string[]) {
    return Bun.spawnSync(["bun", join(import.meta.dir, "seed.ts"), ...args], {
      env: { ...process.env, DATA_DIR: dataDir, WILD_THREAD_MODE: mode, SEED_PASSWORD: password, LOG_LEVEL: "info" },
      stdout: "pipe",
      stderr: "pipe",
    });
  }

  function threadIds(path: string): string[] {
    const db = openDatabase(path);
    try {
      return (db.$client.query("SELECT id FROM thread ORDER BY id").all() as { id: string }[]).map((r) => r.id);
    } finally {
      db.$client.close();
    }
  }

  test("--if-missing は、サーバーが先に作ったプロジェクトのない DB にはデモデータを入れる", () => {
    const dataDir = tempDataDir();
    const path = databasePath({ mode: "shared", dataDir });
    const db = migratedDb(path);
    expect(hasProject(db)).toBe(false);
    expect(run(dataDir, "shared", "--if-missing").exitCode).toBe(0);
    expect(hasProject(db)).toBe(true);
    expect(threadIds(path)).toHaveLength(6);
  });

  test("HOST_SITE_PORT が数でなければ、DB を作らずに失敗する", () => {
    const dataDir = tempDataDir();
    const result = Bun.spawnSync(["bun", join(import.meta.dir, "seed.ts")], {
      env: { ...process.env, DATA_DIR: dataDir, WILD_THREAD_MODE: "shared", HOST_SITE_PORT: "43x0" },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain("HOST_SITE_PORT");
    expect(existsSync(databasePath({ mode: "shared", dataDir }))).toBe(false);
  });

  test("--if-missing は プロジェクトのある DB を残し、引数なしなら作り直す", () => {
    const dataDir = tempDataDir();
    const path = databasePath({ mode: "shared", dataDir });
    expect(run(dataDir, "shared", "--if-missing").exitCode).toBe(0);
    const before = threadIds(path);
    expect(before).toHaveLength(6);

    const skipped = run(dataDir, "shared", "--if-missing");
    expect(skipped.exitCode).toBe(0);
    expect(skipped.stdout.toString()).toContain('"event":"db.seed_skipped"');
    expect(threadIds(path)).toEqual(before);

    expect(run(dataDir, "shared").exitCode).toBe(0);
    const after = threadIds(path);
    expect(after).toHaveLength(6);
    expect(after).not.toEqual(before);
  });

  test("ローカルは DATA_DIR/.local/ に作り、DATA_DIR の直下に DB を置かない", () => {
    const dataDir = tempDataDir();
    expect(run(dataDir, "local").exitCode).toBe(0);
    expect(threadIds(databasePath({ mode: "local", dataDir }))).toHaveLength(6);
    expect(existsSync(join(dataDir, "wild-thread.sqlite"))).toBe(false);
    expect(readFileSync(join(dataDir, ".gitignore"), "utf8")).toBe(".local/\n*.tmp\n");
  });

  test("ローカルの --if-missing は、コメントのファイルがあれば、作業用の SQLite が空でも残す", () => {
    const dataDir = tempDataDir();
    const projectJson = '{ "format": "wild-thread/v1", "name": "リポジトリの" }';
    writeFileSync(join(dataDir, "project.json"), projectJson);
    const kept = run(dataDir, "local", "--if-missing");
    expect(kept.exitCode).toBe(0);
    expect(kept.stdout.toString()).toContain("DATA_DIR has comment files");
    expect(readFileSync(join(dataDir, "project.json"), "utf8")).toBe(projectJson);
    expect(existsSync(join(dataDir, "threads"))).toBe(false);

    const empty = tempDataDir();
    expect(run(empty, "local", "--if-missing").exitCode).toBe(0);
    expect(threadIds(databasePath({ mode: "local", dataDir: empty }))).toHaveLength(6);
  });

  test("動き方とデータの置き場が合わなければ、DB もファイルも作らずに失敗する", () => {
    const local = tempDataDir();
    writeFileSync(join(local, "secret"), "x");
    const refusedLocal = run(local, "local");
    expect(refusedLocal.exitCode).not.toBe(0);
    expect(refusedLocal.stderr.toString()).toContain("holds a shared server's data");
    expect(readdirSync(local)).toEqual(["secret"]);

    const shared = tempDataDir();
    writeFileSync(join(shared, "project.json"), "{}");
    const refusedShared = run(shared, "shared");
    expect(refusedShared.exitCode).not.toBe(0);
    expect(refusedShared.stderr.toString()).toContain("holds the local mode's comment files");
    expect(readdirSync(shared)).toEqual(["project.json"]);
  });

  test("知らない引数では何もせずに失敗する", () => {
    const dataDir = tempDataDir();
    expect(run(dataDir, "shared", "--force").exitCode).not.toBe(0);
    expect(existsSync(databasePath({ mode: "shared", dataDir }))).toBe(false);
  });
});
