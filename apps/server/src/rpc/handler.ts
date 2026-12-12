// /rpc: the oRPC Fetch handler behind Elysia's catch-all route (ADR-003).
import { BodyLimitPlugin, RPCHandler } from "@orpc/server/fetch";
import { importMaxBytes } from "@wild-thread/contract";
import { logRequest, redact } from "../request-log";
import { type Authenticate, Caller, type RpcContext, type Services } from "./context";
import { toApiError } from "./errors";
import { router } from "./router";

/** The largest input is an import file; the rest of the body (JSON, multipart framing) is small. */
const maxBodyBytes = importMaxBytes + 64 * 1024;

const procedureName = (pathname: string) =>
  pathname
    .replace(/^\/rpc\//, "")
    .split("/")
    .filter(Boolean)
    .join(".");

export function createRpcHandler(services: Services, authenticate: Authenticate) {
  const handler = new RPCHandler<RpcContext>(router, {
    plugins: [new BodyLimitPlugin({ maxBodySize: maxBodyBytes })],
    interceptors: [
      // Runs inside oRPC's own catch, so what this throws is what the client receives.
      async ({ next, context, request }) => {
        const startedAt = performance.now();
        const summary = () => ({
          requestId: context.requestId,
          procedure: procedureName(request.url.pathname),
          userId: context.caller.user?.id ?? null,
          startedAt,
        });
        try {
          const result = await next();
          if (result.matched) logRequest(services.log, { ...summary(), status: result.response.status });
          return result;
        } catch (thrown) {
          const error = toApiError(thrown, context.requestId);
          logRequest(services.log, { ...summary(), status: error.status, error });
          throw error;
        }
      },
    ],
    clientInterceptors: [
      // The procedure's input and output at DEBUG (05_operation-runbook.md, section 1).
      async ({ next, input, path, context }) => {
        if (!services.log.enabled("debug")) return next();
        const line = {
          event: "procedure.io",
          requestId: context.requestId,
          procedure: path.join("."),
          input: redact(input),
        };
        try {
          const output = await next();
          services.log.debug({ ...line, output: redact(output) });
          return output;
        } catch (error) {
          services.log.debug(line);
          throw error;
        }
      },
    ],
  });

  /** `clientIp` is the client's address as client-ip.ts works it out; null outside a socket (tests). */
  return async (request: Request, clientIp: string | null): Promise<Response> => {
    const requestId = Bun.randomUUIDv7();
    const startedAt = performance.now();
    const responseCookies: string[] = [];
    const { matched, response } = await handler.handle(request, {
      prefix: "/rpc",
      context: {
        ...services,
        requestId,
        caller: new Caller(request, authenticate, responseCookies),
        clientIp,
        userAgent: request.headers.get("user-agent"),
        origin: request.headers.get("origin"),
        responseCookies,
      },
    });
    if (!matched) {
      const procedure = new URL(request.url).pathname;
      logRequest(services.log, { requestId, procedure, userId: null, status: 404, startedAt });
      return new Response("Not Found", { status: 404, headers: { "X-Request-Id": requestId } });
    }
    response.headers.set("X-Request-Id", requestId);
    for (const cookie of responseCookies) response.headers.append("Set-Cookie", cookie);
    return response;
  };
}
