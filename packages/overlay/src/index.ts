// npm package `wild-thread` (ADR-008): for pages that bundle wild-thread instead of loading /overlay.js.

export type InitOptions = {
  /** The wild-thread server, e.g. "https://review.example.com" or "http://localhost:4310". */
  server: string;
};

/**
 * Shows wild-thread on this page when the page's origin is one of the project's site URLs (on the local server: when
 * the page is on this PC). Elsewhere it shows nothing. Calling it again does nothing. Outside a browser (a page
 * rendered on the server) it does nothing either.
 */
export function init(options: InitOptions): void {
  // The screens load on the first call: some of the libraries they use read window as soon as they are imported, and
  // pages that render on the server import this module there too.
  if (typeof window === "undefined") return;
  import("./start")
    .then(({ start }) => start({ server: options.server }))
    .catch((error: unknown) => console.warn("[wild-thread] could not start", error));
}
