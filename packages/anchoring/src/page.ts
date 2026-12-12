// Which page a thread belongs to (ADR-021) and the version the page declares (ADR-010).
import { headUnits } from "./units";

/**
 * The page path threads are grouped by (ADR-021): `URL.pathname` without the slashes it ends in ("/" stays). Leading
 * slashes become one, since the API's page path must not start with "//", and the path is cut at the API's
 * 2048 code units.
 */
export function pagePathOf(pathname: string): string {
  return headUnits(pathname.replace(/\/+$/, "").replace(/^\/*/, "/"), 2048);
}

/** The content of `<meta name="wild-thread-version">`, trimmed and cut at the API's 200 code units. */
export function readPageVersion(doc: Document = document): string | null {
  const content = doc.querySelector('meta[name="wild-thread-version"]')?.getAttribute("content")?.trim();
  return content ? headUnits(content, 200) : null;
}
