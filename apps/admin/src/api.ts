// The admin's API: same origin, so the Better Auth cookie goes with every call (02-01, section 2).
import { createORPCClient, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { ContractRouterClient } from "@orpc/contract";
import type { Contract, ErrorReason } from "@wild-thread/contract";

export type Api = ContractRouterClient<Contract>;

export function createApi(origin: string = location.origin): Api {
  return createORPCClient(new RPCLink({ url: `${origin}/rpc` }));
}

export function reasonOf(error: unknown): ErrorReason | null {
  if (!(error instanceof ORPCError)) return null;
  const data: unknown = error.data;
  if (typeof data !== "object" || data === null || !("reason" in data)) return null;
  return typeof data.reason === "string" ? (data.reason as ErrorReason) : null;
}

export const isSignedOutError = (error: unknown) => {
  const reason = reasonOf(error);
  return reason === "NOT_SIGNED_IN" || reason === "ACCOUNT_REMOVED";
};

/** Unexpected errors go to the console with their requestId (02-01, section 8). */
export function logError(what: string, error: unknown): void {
  const requestId =
    error instanceof ORPCError && typeof error.data === "object" && error.data && "requestId" in error.data
      ? ` (requestId ${String(error.data.requestId)})`
      : "";
  console.error(`[wild-thread] ${what}${requestId}`, error);
}
