// Error shapes of docs/02-01_system-design-doc.md, section 8: `code` is the common class, `data.reason` is ours.
import { z } from "zod";

export const errorReasons = {
  BAD_REQUEST: ["VALIDATION", "INVALID_URL", "INVALID_IMPORT_FILE", "FILE_TOO_LARGE"],
  UNAUTHORIZED: ["NOT_SIGNED_IN", "ACCOUNT_REMOVED", "CODE_EXPIRED", "AGENT_KEY_INVALID"],
  FORBIDDEN: ["ROLE_REQUIRED", "ORIGIN_NOT_ALLOWED", "CANNOT_REMOVE_OWNER", "LOCAL_MODE", "LOCAL_ONLY", "NOT_SET_UP"],
  NOT_FOUND: ["THREAD_DELETED", "INVITE_REVOKED"],
  CONFLICT: ["DUPLICATE_URL", "EMAIL_TAKEN", "ALREADY_SET_UP"],
  TOO_MANY_REQUESTS: ["RATE_LIMITED"],
  INTERNAL_SERVER_ERROR: ["UNEXPECTED"],
} as const;

export type ErrorCode = keyof typeof errorReasons;
export type ErrorReason = (typeof errorReasons)[ErrorCode][number];

export const errorStatus: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
};

const codeOfReason = new Map<ErrorReason, ErrorCode>(
  (Object.entries(errorReasons) as [ErrorCode, readonly ErrorReason[]][]).flatMap(([code, reasons]) =>
    reasons.map((reason) => [reason, code] as const),
  ),
);

export function isErrorReason(text: string): text is ErrorReason {
  return codeOfReason.has(text as ErrorReason);
}

export function errorCodeOf(reason: ErrorReason): ErrorCode {
  const code = codeOfReason.get(reason);
  if (!code) throw new Error(`unknown error reason ${reason}`);
  return code;
}

const errorData = <R extends readonly [string, ...string[]]>(reasons: R) =>
  z.object({ reason: z.enum(reasons), requestId: z.uuid() });

/** Errors every procedure may return. The server fills requestId (UUID v7) per request. */
export const apiErrors = {
  BAD_REQUEST: { status: 400, data: errorData(errorReasons.BAD_REQUEST) },
  UNAUTHORIZED: { status: 401, data: errorData(errorReasons.UNAUTHORIZED) },
  FORBIDDEN: { status: 403, data: errorData(errorReasons.FORBIDDEN) },
  NOT_FOUND: { status: 404, data: errorData(errorReasons.NOT_FOUND) },
  CONFLICT: { status: 409, data: errorData(errorReasons.CONFLICT) },
  TOO_MANY_REQUESTS: { status: 429, data: errorData(errorReasons.TOO_MANY_REQUESTS) },
  INTERNAL_SERVER_ERROR: { status: 500, data: errorData(errorReasons.INTERNAL_SERVER_ERROR) },
};
