// `make backup`, and `bun run backup` in the release image. Contents and restore: docs/05_operation-runbook.md, section 5.
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { copyFile, cp } from "node:fs/promises";
import { join } from "node:path";
import { type Config, databasePath, loadConfig } from "./config";
import { createLogger } from "./log";

/** ISO 8601 basic format in UTC (20261212T063000Z): sorts by time and has no characters Windows rejects in names. */
export function backupDirName(now: Date): string {
  return `${now.toISOString().slice(0, 19).replaceAll("-", "").replaceAll(":", "")}Z`;
}

/** Writes DATA_DIR/backups/<time>/ and returns its path. Shared mode only. */
export async function createBackup(config: Config, now = new Date()): Promise<string> {
  if (config.mode === "local") {
    throw new Error(
      "backup is for the shared mode. In the local mode the comment files in the repository are the source of truth and git keeps their history (ADR-025)",
    );
  }
  const dbPath = databasePath(config);
  if (!existsSync(dbPath)) throw new Error(`no database at ${dbPath}`);

  const dest = join(config.dataDir, "backups", backupDirName(now));
  mkdirSync(join(config.dataDir, "backups"), { recursive: true });
  // Not recursive, so a second backup within the same second fails instead of mixing into the first one.
  // Owner-only, like the copy inside: sessions, password hashes and the secret stay unreadable to other users of the
  // host after `docker cp`. The restore command runs as root for that reason (docs/05_operation-runbook.md, section 5).
  mkdirSync(dest, { mode: 0o700 });
  try {
    // VACUUM INTO writes a consistent snapshot while the server keeps writing.
    const db = new Database(dbPath, { readwrite: true, create: false });
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      db.query("VACUUM INTO ?").run(join(dest, "wild-thread.sqlite"));
    } finally {
      db.close();
    }
    chmodSync(join(dest, "wild-thread.sqlite"), 0o600);
    // The restore command copies screenshots/ unconditionally, so the backup always has one.
    const screenshots = join(config.dataDir, "screenshots");
    if (existsSync(screenshots)) await cp(screenshots, join(dest, "screenshots"), { recursive: true });
    else mkdirSync(join(dest, "screenshots"));
    // Absent when BETTER_AUTH_SECRET is passed as an environment variable.
    const secret = join(config.dataDir, "secret");
    if (existsSync(secret)) await copyFile(secret, join(dest, "secret"));
  } catch (error) {
    // A half-written backup would look like a complete one.
    rmSync(dest, { recursive: true, force: true });
    throw error;
  }
  return dest;
}

if (import.meta.main) {
  let log = createLogger("info");
  try {
    const config = loadConfig();
    log = createLogger(config.logLevel);
    const path = await createBackup(config);
    log.info({ event: "backup.created", path });
  } catch (error) {
    log.error({ event: "backup.failed", error });
    process.exit(1);
  }
}
