// Test helper, not part of the package's exports.

/**
 * Puts a page into the window's document. happy-dom's Range only works there: in a document from DOMParser or
 * createHTMLDocument, setEnd collapses the range onto its end.
 */
export function loadPage(html: string): Document {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  document.removeChild(document.documentElement);
  document.appendChild(document.importNode(parsed.documentElement, true));
  return document;
}
