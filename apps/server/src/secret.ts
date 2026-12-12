// The key Better Auth signs sessions with (ADR-023). The shared mode only: the local mode has no sign-in (ADR-024).
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config";

export const secretPath = (dataDir: string) => join(dataDir, "secret");

function readSecret(path: string): string | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  // An empty key would sign nothing; making a new one silently would sign everyone out without a word.
  if (text === "") throw new Error(`${path} is empty; delete it to create a new key (everyone signs in again)`);
  return text;
}

/**
 * BETTER_AUTH_SECRET when given; otherwise the key in DATA_DIR/secret, created on the first start. The file is the
 * owner's only (0600), like the backups, and is created exclusively so that a key once written is never replaced.
 */
export function loadAuthSecret(config: Pick<Config, "authSecret" | "dataDir">): string {
  if (config.authSecret) return config.authSecret;
  const path = secretPath(config.dataDir);
  const existing = readSecret(path);
  if (existing) return existing;
  mkdirSync(config.dataDir, { recursive: true });
  try {
    writeFileSync(path, `${randomBytes(32).toString("base64url")}\n`, { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const created = readSecret(path);
  if (!created) throw new Error(`${path} could not be created`);
  return created;
}
