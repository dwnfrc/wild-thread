// Environment variables: names and defaults are defined in docs/03_dev-setup.md (環境変数).
import { join, resolve } from "node:path";

export type Mode = "shared" | "local";
export type LogLevel = "debug" | "info" | "warn" | "error";
export type Env = Record<string, string | undefined>;

export type Config = {
  mode: Mode;
  /** Absolute path of DATA_DIR (ADR-023). */
  dataDir: string;
  logLevel: LogLevel;
  port: number;
  /** Origin of PUBLIC_URL: the server as browsers see it. Invite links and the admin's own origin derive from it. */
  publicOrigin: string;
};

const modes: readonly Mode[] = ["shared", "local"];
const logLevels: readonly LogLevel[] = ["debug", "info", "warn", "error"];

function pick<T extends string>(name: string, value: string | undefined, allowed: readonly T[], fallback: T): T {
  if (value === undefined || value === "") return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new Error(`${name} must be one of ${allowed.join(", ")} (got "${value}")`);
}

/** An unset or empty variable gives the fallback; anything but an integer from 1 to 65535 throws. */
export function parsePort(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`${name} must be an integer from 1 to 65535 (got "${value}")`);
  }
  return port;
}

/**
 * An unset or empty variable gives the fallback. Anything but an http(s) URL without a path, query or credentials
 * throws: the admin is served from the root, so a path would only produce invite links that do not open.
 */
export function parsePublicUrl(value: string | undefined, fallback: string): string {
  const text = value === undefined || value === "" ? fallback : value;
  const url = URL.canParse(text) ? new URL(text) : null;
  const plain =
    url !== null &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.pathname === "/" &&
    url.search === "" &&
    url.hash === "" &&
    url.username === "" &&
    url.password === "";
  if (!url || !plain) throw new Error(`PUBLIC_URL must be an http(s) URL without a path (got "${text}")`);
  return url.origin;
}

/** Throws when a variable has a value outside the documented set, so that a typo stops the server instead of switching modes. */
export function loadConfig(env: Env = process.env): Config {
  return {
    mode: pick("WILD_THREAD_MODE", env.WILD_THREAD_MODE, modes, "shared"),
    dataDir: resolve(env.DATA_DIR || "./data"),
    logLevel: pick("LOG_LEVEL", env.LOG_LEVEL, logLevels, "info"),
    port: parsePort("PORT", env.PORT, 4310),
    publicOrigin: parsePublicUrl(env.PUBLIC_URL, "http://localhost:4310"),
  };
}

/** The shared mode keeps the database in DATA_DIR; the local mode keeps it in DATA_DIR/.local/, which git ignores (ADR-025). */
export function databasePath(config: Pick<Config, "mode" | "dataDir">): string {
  return config.mode === "local"
    ? join(config.dataDir, ".local", "wild-thread.sqlite")
    : join(config.dataDir, "wild-thread.sqlite");
}
