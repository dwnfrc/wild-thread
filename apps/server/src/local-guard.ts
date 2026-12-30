// The local mode accepts requests from this PC only (ADR-024). Publishing the port on 127.0.0.1 keeps other machines
// out; these checks stop browsers from being turned against the server: DNS rebinding (Host) and pages of other
// sites writing to it (Origin).
import { isLocalHost, localOriginOf } from "@wild-thread/contract";
import type { Config } from "./config";

const extensionOrigin = /^chrome-extension:\/\/([a-p]{32})$/;

/** Why a request is refused, or null when it may pass. */
export function localRejection(request: Request, config: Pick<Config, "publicOrigin" | "extensionIds">): string | null {
  const host = request.headers.get("host");
  if (host === null || !isLocalHost(host)) return `Host ${host ?? "(none)"} is not this PC`;
  const origin = request.headers.get("origin");
  if (origin === null) {
    // Without an Origin, only reading passes: /rpc takes POST only, so that leaves static files, the admin's pages,
    // /screenshots, /healthz and /agent, which the local mode refuses itself.
    return request.method === "GET" || request.method === "HEAD" ? null : "a request that writes needs an Origin";
  }
  if (origin === config.publicOrigin || localOriginOf(origin) === origin) return null;
  const extension = extensionOrigin.exec(origin)?.[1];
  if (extension !== undefined && config.extensionIds.includes(extension)) return null;
  return `Origin ${origin} is not of this PC`;
}
