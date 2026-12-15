// /assets/fonts/ (ADR-009): fonts.css and the files it names, for any origin (CORS in cors.ts).
import { buildFonts, type Fonts } from "@wild-thread/tokens/fonts";
import type { Mode } from "./config";
import type { Logger } from "./log";
import { logRequest } from "./request-log";
import { toApiError } from "./rpc/errors";

/**
 * Headers of a font answer. The shared mode allows every origin on every answer, not only on cross-origin requests
 * (cors.ts): the answers are cached for a day (the file names carry no version), and a shared cache in front of the
 * server (04, a tunnel) would otherwise hand the copy fetched by the admin, without the header, to a reviewed site.
 * The local mode allows only this PC's origins (cors.ts), so its answers stay out of shared caches, and every answer
 * varies by Origin: the browser's own cache would otherwise hand the admin's copy, without the header, to a page.
 */
function fontHeaders(mode: Mode, requestId: string): Headers {
  const headers = new Headers({ "X-Request-Id": requestId });
  if (mode === "shared") {
    headers.set("Cache-Control", "public, max-age=86400");
    headers.set("Access-Control-Allow-Origin", "*");
  } else {
    headers.set("Cache-Control", "private, max-age=86400");
    headers.set("Vary", "Origin");
  }
  return headers;
}

/**
 * The list is built on the first request, so a server without the font files still starts and only these requests
 * fail. A failure answers in the API's error shape with the cause in the log only (02-01, section 8), and is not
 * cached.
 */
export function fontHandler(log: Logger, mode: Mode, build: () => Fonts = buildFonts) {
  let fonts: Fonts | undefined;
  return async (request: Request, file: string): Promise<Response> => {
    const requestId = Bun.randomUUIDv7();
    const startedAt = performance.now();
    const headers = fontHeaders(mode, requestId);
    try {
      fonts ??= build();
      if (file === "fonts.css") {
        headers.set("Content-Type", "text/css; charset=utf-8");
        return new Response(fonts.css, { headers });
      }
      const path = fonts.files.get(file);
      if (!path) {
        headers.set("Cache-Control", "no-store");
        return new Response("Not Found", { status: 404, headers });
      }
      const font = Bun.file(path);
      if (!(await font.exists())) throw new Error(`font file missing: ${file}`);
      headers.set("Content-Type", "font/woff2");
      return new Response(font, { headers });
    } catch (thrown) {
      headers.set("Cache-Control", "no-store");
      const error = toApiError(thrown, requestId);
      const procedure = new URL(request.url).pathname;
      logRequest(log, { requestId, procedure, userId: null, status: error.status, startedAt, error });
      return Response.json(error.toJSON(), { status: error.status, headers });
    }
  };
}
