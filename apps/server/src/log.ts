// One JSON object per line on stdout (docs/02-01_system-design-doc.md, section 11).
import type { LogLevel } from "./config";

const rank: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export type LogFields = { event: string; error?: unknown } & Record<string, unknown>;

export type Logger = Record<LogLevel, (fields: LogFields) => void>;

function serializeError(error: unknown): unknown {
  if (error instanceof Error) return { name: error.name, message: error.message, stack: error.stack };
  return error;
}

export function createLogger(minLevel: LogLevel, write: (line: string) => void = (line) => console.log(line)): Logger {
  const emit = (level: LogLevel) => (fields: LogFields) => {
    if (rank[level] < rank[minLevel]) return;
    const { error, ...rest } = fields;
    const entry: Record<string, unknown> = { time: new Date().toISOString(), level, ...rest };
    if (error !== undefined) entry.error = serializeError(error);
    write(JSON.stringify(entry));
  };
  return { debug: emit("debug"), info: emit("info"), warn: emit("warn"), error: emit("error") };
}
