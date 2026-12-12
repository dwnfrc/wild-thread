import { join } from "node:path";
import { createApp } from "./app";
import { databasePath, loadConfig } from "./config";
import { applyMigrations, openDatabase } from "./db/client";
import { createLogger } from "./log";

// Resolved from this entry so that it points at apps/server/drizzle when run from source or from
// apps/server/dist/server.js, and at /app/drizzle in the release image (Dockerfile).
const migrationsFolder = join(import.meta.dir, "..", "drizzle");

let log = createLogger("info");
try {
  const config = loadConfig();
  log = createLogger(config.logLevel);
  const path = databasePath(config);
  const db = openDatabase(path);
  const applied = applyMigrations(db, migrationsFolder);
  log.info({ event: "db.migrated", applied, path });

  // No sign-in method is wired into the server yet, so every request reaches the procedures as anonymous.
  const authenticate = async () => null;
  // Listen on 0.0.0.0 because the container port is published; publishing to 127.0.0.1 is what keeps other machines out (ADR-024).
  createApp({ db, log, config, authenticate }).listen({ hostname: "0.0.0.0", port: config.port });
  log.info({ event: "server.started", port: config.port, mode: config.mode });
} catch (error) {
  // Exiting lets the container stop with the cause in its log (docs/05_operation-runbook.md, section 3).
  log.error({ event: "server.start_failed", error });
  process.exit(1);
}
