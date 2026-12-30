import { join } from "node:path";
import { createApp } from "./app";
import { startLoginCodeSweeper } from "./auth/login-codes";
import { databasePath, loadConfig } from "./config";
import { applyMigrations, openDatabase } from "./db/client";
import { assertDataDirMatchesMode, ensureGitignore, removeOldDatabase, removeTempFiles } from "./local/files";
import { LocalSync } from "./local/sync";
import { createLogger } from "./log";
import { assertProjectMode } from "./mode";
import { loadAuthSecret } from "./secret";

// Resolved from this entry so that they point into the repository when run from apps/server/src or
// apps/server/dist/server.js. The release image has to put the migrations, the admin's build and overlay.js at the
// same relative paths from its server.js (Dockerfile).
const migrationsFolder = join(import.meta.dir, "..", "drizzle");
const adminDir = join(import.meta.dir, "..", "..", "admin", "dist");
const overlayFile = join(import.meta.dir, "..", "..", "..", "packages", "overlay", "dist", "overlay.js");

let log = createLogger("info");
try {
  const config = loadConfig();
  log = createLogger(config.logLevel);
  assertDataDirMatchesMode(config);
  const tempFiles = await removeTempFiles(config.dataDir);
  if (tempFiles > 0) log.info({ event: "data.temp_files_removed", files: tempFiles });
  if (config.mode === "local") {
    // Before anything is written: on a full disk, this frees the space the start needs.
    const old = await removeOldDatabase(config.dataDir);
    if (old.removed > 0) log.info({ event: "local.old_database_removed", files: old.removed });
    if (old.kept.length > 0) log.warn({ event: "local.old_database_kept", paths: old.kept, error: old.error });
    // Before the working SQLite appears in .local/, so that git never offers it for a commit (ADR-025).
    await ensureGitignore(config.dataDir);
  }
  const path = databasePath(config);
  const db = openDatabase(path);
  const applied = applyMigrations(db, migrationsFolder);
  log.info({ event: "db.migrated", applied, path });
  assertProjectMode(db, config.mode);

  const shared = config.mode === "shared";
  const secret = shared ? loadAuthSecret(config) : null;
  const local = shared ? null : new LocalSync({ db, log, dataDir: config.dataDir });
  // The first scan finishes before the server listens, so that the first request already sees the files.
  await local?.start();
  // Listen on 0.0.0.0 because the container port is published; publishing to 127.0.0.1 is what keeps other machines out (ADR-024).
  createApp({ db, log, config, secret, local, adminDir, overlayFile }).listen({
    hostname: "0.0.0.0",
    port: config.port,
  });
  if (shared) startLoginCodeSweeper(db, log);
  log.info({ event: "server.started", port: config.port, mode: config.mode });
} catch (error) {
  // Exiting lets the container stop with the cause in its log (docs/05_operation-runbook.md, section 3).
  log.error({ event: "server.start_failed", error });
  process.exit(1);
}
