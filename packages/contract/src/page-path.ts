import { urlMax } from "./limits";

/**
 * The page path threads are grouped by (ADR-021): `URL.pathname` without the slashes it ends in ("/" stays). Leading
 * slashes become one, since the API's page path must not start with "//", and the path is cut at the API's limit.
 * `URL.pathname` is ASCII, so the cut cannot split a character.
 */
export function pagePathOf(pathname: string): string {
  let end = pathname.length;
  // Not /\/+$/: it takes the square of a row of slashes inside the path, and guests can have such paths stored.
  while (pathname[end - 1] === "/") end -= 1;
  return pathname.slice(0, end).replace(/^\/*/, "/").slice(0, urlMax);
}
