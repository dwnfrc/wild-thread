import { implement } from "@orpc/server";
import { contract } from "@wild-thread/contract";
import type { RpcContext } from "./context";

/**
 * The implementer of the contract. Input is validated after every middleware and output right at the handler, so
 * that role checks and rate limits come before validation (oRPC validates first by default).
 */
export const impl = implement(contract, {
  initialInputValidationIndex: Number.POSITIVE_INFINITY,
  initialOutputValidationIndex: Number.POSITIVE_INFINITY,
}).$context<RpcContext>();
