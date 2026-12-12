import { join } from "node:path";
import { createApp } from "./app";
import { startLoginCodeSweeper } from "./auth/login-codes";
import { databasePath, loadConfig } from "./config";
import { applyMigrations, openDatabase } from "./db/client";
import { createLogger } from "./log";
import { assertProjectMode } from "./mode";
import { loadAuthSecret } from "./secret";

// Resolved from this entry so that they point into the repository when run from apps/server/src or
// apps/server/dist/server.js. The release image has to put the migrations and the admin's build at the same relative
// paths from its server.js (Dockerfile).
const migrationsFolder = join(import.meta.dir, "..", "drizzle");
const adminDir = join(import.meta.dir, "..", "..", "admin", "dist");

let log = createLogger("info");
try {
  const config = loadConfig();
  log = createLogger(config.logLevel);
  const path = databasePath(config);
  const db = openDatabase(path);
  const applied = applyMigrations(db, migrationsFolder);
  log.info({ event: "db.migrated", applied, path });
  assertProjectMode(db, config.mode);

  const shared = config.mode === "shared";
  const secret = shared ? loadAuthSecret(config) : null;
  // Listen on 0.0.0.0 because the container port is published; publishing to 127.0.0.1 is what keeps other machines out (ADR-024).
  createApp({ db, log, config, secret, adminDir }).listen({ hostname: "0.0.0.0", port: config.port });
  if (shared) startLoginCodeSweeper(db, log);
  log.info({ event: "server.started", port: config.port, mode: config.mode });
} catch (error) {
  // Exiting lets the container stop with the cause in its log (docs/05_operation-runbook.md, section 3).
  log.error({ event: "server.start_failed", error });
  process.exit(1);
}
