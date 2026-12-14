// npm package `wild-thread` (ADR-008): for pages that bundle wild-thread instead of loading /overlay.js.
import { start } from "./start";

export type InitOptions = {
  /** The wild-thread server, e.g. "https://review.example.com" or "http://localhost:4310". */
  server: string;
};

/**
 * Shows wild-thread on this page when the page's origin is one of the project's site URLs (on the local server: when
 * the page is on this PC). Elsewhere it shows nothing. Calling it again does nothing.
 */
export function init(options: InitOptions): void {
  start({ server: options.server });
}
