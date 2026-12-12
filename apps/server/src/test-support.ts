import { afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config, LogLevel } from "./config";
import { applyMigrations, type Db, openDatabase, repoMigrationsFolder } from "./db/client";
import { createLogger } from "./log";

/** The extension the tests allow (EXTENSION_IDS). */
export const testExtensionId = "abcdefghijklmnopabcdefghijklmnop";

/** Better Auth's key in tests; long enough for its checks. */
export const testAuthSecret = "wild-thread-test-secret-0123456789abcdef";

/**
 * Call at the top level of each test file. bun test evaluates this module once for all files, so a hook registered
 * here at import time would only run for the first file.
 */
export function useTestResources() {
  const dirs: string[] = [];
  const dbs: Db[] = [];

  afterEach(() => {
    for (const db of dbs.splice(0)) db.$client.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A DATA_DIR in the system temp directory, removed after each test. */
  const tempDataDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "wild-thread-test-"));
    dirs.push(dir);
    return dir;
  };

  return {
    tempDataDir,
    testConfig: (mode: Config["mode"]): Config => ({
      mode,
      dataDir: tempDataDir(),
      logLevel: "error",
      port: 4310,
      publicOrigin: "http://localhost:4310",
      authSecret: null,
      extensionIds: [testExtensionId],
      trustedProxies: [],
    }),
    /** Opens and migrates a database that is closed after each test. */
    migratedDb: (path: string): Db => {
      const db = openDatabase(path);
      dbs.push(db);
      applyMigrations(db, repoMigrationsFolder);
      return db;
    },
  };
}

export function memoryLogger(level: LogLevel = "debug") {
  const lines: Record<string, unknown>[] = [];
  return { lines, log: createLogger(level, (line) => lines.push(JSON.parse(line))) };
}
