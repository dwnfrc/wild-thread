// The one summary line per API request (02-01, section 11; levels in 05_operation-runbook.md, section 1).
import type { ErrorReason } from "@wild-thread/contract";
import type { Logger } from "./log";
import type { ApiError } from "./rpc/errors";

/** Reasons the runbook asks to see at WARN: rate limits, origins that are not allowed, expired codes, unknown keys. */
const warnReasons = new Set<ErrorReason>([
  "RATE_LIMITED",
  "ORIGIN_NOT_ALLOWED",
  "LOCAL_ONLY",
  "CODE_EXPIRED",
  "AGENT_KEY_INVALID",
]);

export type RequestSummary = {
  requestId: string;
  /** Procedure name (thread.create) or, outside /rpc, the path. */
  procedure: string;
  userId: string | null;
  /** The key an AI agent called with (/agent/*); left out elsewhere. */
  agentKeyId?: number | null;
  status: number;
  startedAt: number;
  error?: ApiError;
};

export function logRequest(log: Logger, summary: RequestSummary): void {
  const { error } = summary;
  const reason = error?.data.reason ?? null;
  const level = summary.status >= 500 ? "error" : reason && warnReasons.has(reason) ? "warn" : "info";
  log[level]({
    event: "request",
    requestId: summary.requestId,
    procedure: summary.procedure,
    userId: summary.userId,
    ...(summary.agentKeyId === undefined ? {} : { agentKeyId: summary.agentKeyId }),
    status: summary.status,
    code: error?.code ?? null,
    reason,
    durationMs: Math.round(performance.now() - summary.startedAt),
    // Only failures the server did not expect carry the stack; the others are the caller's doing.
    ...(level === "error" && error ? { error: error.cause ?? error } : {}),
  });
}

/** Fields whose values must not reach the log at any level: passwords, tokens, agent keys and login codes (and URLs carrying one). */
const secretKeys = new Set(["password", "token", "code", "key", "redirectTo"]);

/** The token part of an invite link, wherever a URL with one appears (project.get, reissueInvite). */
const inviteToken = /\/invite\/[^/?#\s]+/g;

/** A copy fit for DEBUG lines: secrets masked, files reduced to their name, type and size. */
export function redact(value: unknown): unknown {
  if (typeof value === "string") return value.replace(inviteToken, "/invite/[redacted]");
  if (value instanceof Blob) {
    return { file: value instanceof File ? value.name : null, type: value.type, size: value.size };
  }
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, secretKeys.has(key) ? "[redacted]" : redact(inner)]),
    );
  }
  return value;
}
