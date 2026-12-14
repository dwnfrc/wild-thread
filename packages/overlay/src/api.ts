// The server's API as the page sees it (02-01, section 2): oRPC over fetch, with the bearer token in the shared mode
// and nothing in the local mode (ADR-024). Only types come from the contract, so Zod stays out of overlay.js.
import { createORPCClient, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { ContractRouterClient } from "@orpc/contract";
import type { Contract, ErrorReason } from "@wild-thread/contract";

export type Api = ContractRouterClient<Contract>;

export function createApi(server: string, token: () => string | null): Api {
  const link = new RPCLink({
    url: `${server}/rpc`,
    headers: () => {
      const value = token();
      return value ? { authorization: `Bearer ${value}` } : {};
    },
  });
  return createORPCClient(link);
}

/** wild-thread's reason of an API error (02-01, section 8); null for a network failure or anything else. */
export function reasonOf(error: unknown): ErrorReason | null {
  if (!(error instanceof ORPCError)) return null;
  const data: unknown = error.data;
  if (typeof data !== "object" || data === null || !("reason" in data)) return null;
  return typeof data.reason === "string" ? (data.reason as ErrorReason) : null;
}

/** The token is gone or no good: the page shows the signed-out state (02-01, section 8). */
export const isSignedOutError = (error: unknown) => {
  const reason = reasonOf(error);
  return reason === "NOT_SIGNED_IN" || reason === "ACCOUNT_REMOVED";
};

/** No answer from the server, or one it could not give (UNEXPECTED): the "サーバーにつながらない" state. */
export const isUnreachable = (error: unknown) => !(error instanceof ORPCError) || error.status >= 500;

/** Errors go to the console with wild-thread's prefix and never out to the page (02-01, section 11). */
export function logError(what: string, error: unknown): void {
  const requestId =
    error instanceof ORPCError && typeof error.data === "object" && error.data && "requestId" in error.data
      ? ` (requestId ${String(error.data.requestId)})`
      : "";
  console.warn(`[wild-thread] ${what}${requestId}`, error);
}
