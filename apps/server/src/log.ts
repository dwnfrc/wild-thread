// One JSON object per line on stdout (docs/02-01_system-design-doc.md, section 11).
import { DrizzleQueryError } from "drizzle-orm";
import type { LogLevel } from "./config";

const rank: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export type LogFields = { event: string; error?: unknown } & Record<string, unknown>;

export type Logger = Record<LogLevel, (fields: LogFields) => void> & {
  /** Whether a line of this level is written, to skip building costly fields. */
  enabled: (level: LogLevel) => boolean;
};

type Issue = { message?: unknown; path?: readonly unknown[] };

/**
 * Name, message and stack, following `cause` a few levels (oRPC wraps the original error). Validation issues keep
 * only their path and message, since an issue's input could be a password or a token.
 */
function serializeError(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error)) return error;
  let { message, stack } = error;
  // drizzle puts the bound values of a failed query in its message (and so its stack); they can be a session token
  // or a password hash. The query alone says what failed.
  if (error instanceof DrizzleQueryError) {
    message = `Failed query: ${error.query}`;
    stack = stack?.replace(error.message, () => message);
  }
  const entry: Record<string, unknown> = { name: error.name, message, stack };
  if ("issues" in error && Array.isArray(error.issues)) {
    entry.issues = (error.issues as Issue[]).map((issue) => ({ path: issue.path, message: issue.message }));
  }
  if (error.cause !== undefined && depth < 3) entry.cause = serializeError(error.cause, depth + 1);
  return entry;
}

export function createLogger(minLevel: LogLevel, write: (line: string) => void = (line) => console.log(line)): Logger {
  const emit = (level: LogLevel) => (fields: LogFields) => {
    if (rank[level] < rank[minLevel]) return;
    const { error, ...rest } = fields;
    const entry: Record<string, unknown> = { time: new Date().toISOString(), level, ...rest };
    if (error !== undefined) entry.error = serializeError(error);
    write(JSON.stringify(entry));
  };
  return {
    debug: emit("debug"),
    info: emit("info"),
    warn: emit("warn"),
    error: emit("error"),
    enabled: (level) => rank[level] >= rank[minLevel],
  };
}
