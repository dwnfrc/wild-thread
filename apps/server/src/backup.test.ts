import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backupDirName, createBackup } from "./backup";
import { databasePath } from "./config";
import { seedDemoData } from "./db/seed";
import { useTestResources } from "./test-support";

const { migratedDb, testConfig } = useTestResources();

const now = new Date("2026-12-12T06:30:00.123Z");

async function seededConfig() {
  const config = testConfig("shared");
  const db = migratedDb(databasePath(config));
  await seedDemoData(db, { mode: "shared", password: "pw-for-tests", hostSiteUrl: "http://localhost:4320" });
  return { config, db };
}

describe("backupDirName", () => {
  test("UTC の ISO 8601 基本形式", () => {
    expect(backupDirName(now)).toBe("20261212T063000Z");
  });
});

describe("createBackup（05_operation-runbook.md の5章）", () => {
  test("DATA_DIR/backups/<日時>/ に、開ける SQLite の写し、screenshots/、secret を書く", async () => {
    const { config, db } = await seededConfig();
    mkdirSync(join(config.dataDir, "screenshots"));
    writeFileSync(join(config.dataDir, "screenshots", "a.webp"), "webp");
    writeFileSync(join(config.dataDir, "secret"), "s3cret", { mode: 0o600 });
    // Writes the server makes while the backup runs stay in the WAL; the copy must include them.
    db.$client.exec("UPDATE project SET name = 'renamed' WHERE id = 1");

    const dest = await createBackup(config, now);
    expect(dest).toBe(join(config.dataDir, "backups", "20261212T063000Z"));
    expect(statSync(dest).mode & 0o777).toBe(0o700);
    expect(statSync(join(dest, "wild-thread.sqlite")).mode & 0o777).toBe(0o600);

    const copy = new Database(join(dest, "wild-thread.sqlite"), { readonly: true });
    try {
      expect(copy.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
      expect(copy.query("SELECT name FROM project").get()).toEqual({ name: "renamed" });
      expect(copy.query("SELECT count(*) AS n FROM thread").get()).toEqual({ n: 6 });
      expect(copy.query("SELECT count(*) AS n FROM comment").get()).toEqual({ n: 11 });
    } finally {
      copy.close();
    }
    expect(readFileSync(join(dest, "screenshots", "a.webp"), "utf8")).toBe("webp");
    expect(readFileSync(join(dest, "secret"), "utf8")).toBe("s3cret");
    expect(statSync(join(dest, "secret")).mode & 0o777).toBe(0o600);
  });

  test("screenshots/ と secret がなければ、空の screenshots/ だけを作る（戻す手順が screenshots/ を写すため）", async () => {
    const { config } = await seededConfig();
    const dest = await createBackup(config, now);
    expect(readdirSync(dest).sort()).toEqual(["screenshots", "wild-thread.sqlite"]);
    expect(readdirSync(join(dest, "screenshots"))).toEqual([]);
  });

  test("同じ秒の2回目は、1回目に混ぜずに失敗する", async () => {
    const { config } = await seededConfig();
    await createBackup(config, now);
    await expect(createBackup(config, now)).rejects.toThrow();
    expect(readdirSync(join(config.dataDir, "backups"))).toEqual(["20261212T063000Z"]);
  });

  test("写しを取れなければ、書きかけのフォルダを残さない", async () => {
    const config = testConfig("shared");
    writeFileSync(databasePath(config), Buffer.alloc(8192, 0x5a));
    await expect(createBackup(config, now)).rejects.toThrow();
    expect(readdirSync(join(config.dataDir, "backups"))).toEqual([]);
  });

  test("DB がなければ何も作らずに失敗する", async () => {
    const config = testConfig("shared");
    await expect(createBackup(config, now)).rejects.toThrow("no database");
    expect(existsSync(join(config.dataDir, "backups"))).toBe(false);
  });

  test("ローカルでは作らない（ADR-025）", async () => {
    const config = testConfig("local");
    migratedDb(databasePath(config));
    await expect(createBackup(config, now)).rejects.toThrow("shared mode");
    expect(existsSync(join(config.dataDir, "backups"))).toBe(false);
  });
});
