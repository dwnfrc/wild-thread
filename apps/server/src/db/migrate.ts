// `make db-migrate`: applies the migrations to the database of WILD_THREAD_MODE and DATA_DIR.
// The server applies them on startup as well (ADR-004).
import { databasePath, loadConfig } from "../config";
import { createLogger } from "../log";
import { applyMigrations, openDatabase, repoMigrationsFolder } from "./client";

const config = loadConfig();
const log = createLogger(config.logLevel);
const path = databasePath(config);
const db = openDatabase(path);
try {
  const applied = applyMigrations(db, repoMigrationsFolder);
  log.info({ event: "db.migrated", applied, path });
} finally {
  db.$client.close();
}
