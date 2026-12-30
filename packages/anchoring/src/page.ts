// The version the page declares (ADR-010).
import { headUnits } from "./units";

/** The content of `<meta name="wild-thread-version">`, trimmed and cut at the API's 200 code units. */
export function readPageVersion(doc: Document = document): string | null {
  const content = doc.querySelector('meta[name="wild-thread-version"]')?.getAttribute("content")?.trim();
  return content ? headUnits(content, 200) : null;
}
