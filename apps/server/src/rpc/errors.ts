// Turns whatever a request throws into the error shape of 02-01, section 8.
import { ORPCError, ValidationError } from "@orpc/server";
import { type ErrorCode, type ErrorReason, errorCodeOf, errorStatus, isErrorReason } from "@wild-thread/contract";

export type ApiErrorData = { reason: ErrorReason; requestId: string };
export type ApiError = ORPCError<ErrorCode, ApiErrorData>;

/** What handlers and middlewares throw. The request ID is added on the way out (toApiError). */
export function apiError(reason: ErrorReason, message: string): ORPCError<ErrorCode, { reason: ErrorReason }> {
  const code = errorCodeOf(reason);
  return new ORPCError(code, { status: errorStatus[code], message, data: { reason } });
}

function reasonOf(data: unknown): ErrorReason | null {
  if (typeof data !== "object" || data === null || !("reason" in data)) return null;
  return typeof data.reason === "string" && isErrorReason(data.reason) ? data.reason : null;
}

type Issue = { code?: unknown; origin?: unknown; message: string; path?: readonly unknown[] };

const issuesOf = (cause: unknown): Issue[] => (cause instanceof ValidationError ? (cause.issues as Issue[]) : []);

function describeIssues(issues: Issue[]): string {
  return issues
    .map((issue) => {
      const path = (issue.path ?? []).map((key) => (typeof key === "object" && key && "key" in key ? key.key : key));
      return path.length > 0 ? `${path.join(".")}: ${issue.message}` : issue.message;
    })
    .join("; ");
}

/**
 * Maps an error thrown while handling /rpc: our own errors keep their reason, oRPC's input errors become VALIDATION
 * (FILE_TOO_LARGE for a file over its limit or a body over the body limit), and everything else, output validation
 * included, becomes UNEXPECTED without revealing its message.
 */
export function toApiError(error: unknown, requestId: string): ApiError {
  const make = (reason: ErrorReason, message: string): ApiError => {
    const code = errorCodeOf(reason);
    return new ORPCError(code, {
      defined: true,
      status: errorStatus[code],
      message,
      data: { reason, requestId },
      cause: error,
    });
  };
  if (error instanceof ORPCError) {
    const reason = reasonOf(error.data);
    if (reason) return make(reason, error.message);
    if (error.code === "BAD_REQUEST") {
      const issues = issuesOf(error.cause);
      const tooLarge = issues.some((issue) => issue.code === "too_big" && issue.origin === "file");
      const detail = describeIssues(issues);
      return make(tooLarge ? "FILE_TOO_LARGE" : "VALIDATION", detail ? `${error.message}: ${detail}` : error.message);
    }
    if (error.code === "PAYLOAD_TOO_LARGE") return make("FILE_TOO_LARGE", "request body is too large");
  }
  return make("UNEXPECTED", "unexpected error");
}
