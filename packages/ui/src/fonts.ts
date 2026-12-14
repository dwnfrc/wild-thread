// Inter and Noto Sans JP under wild-thread's own names (ADR-009). @font-face does not work inside a shadow root, so
// the rules go into the document's adoptedStyleSheets, once per document. `base` is where fonts.css and the font
// files are served: the server's /assets/fonts/ or the extension's fonts/.
const added = new WeakMap<Document, Promise<boolean>>();

async function add(doc: Document, base: URL): Promise<boolean> {
  try {
    const res = await fetch(new URL("fonts.css", base));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // fonts.css names the files relative to itself. A constructed sheet resolves them against the page instead (Chrome
    // ignores its baseURL for @font-face), so they are made absolute first.
    const css = (await res.text()).replace(/url\(([^)]+)\)/g, (_, file: string) => `url(${new URL(file, base).href})`);
    const sheet = new CSSStyleSheet();
    await sheet.replace(css);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    return true;
  } catch (error) {
    // The design's fallback: the OS fonts (ADR-009). The reason goes to the console for whoever set the page up.
    console.warn("wild-thread: fonts not loaded, using the system fonts", error);
    return false;
  }
}

/**
 * Resolves to whether the fonts were added; on failure the screens show in the OS fonts and a later call tries again
 * (after the server is back). `base` may be relative to the document ("/assets/fonts/" in the admin).
 */
export function loadFonts(base: string | URL, doc: Document = document): Promise<boolean> {
  const existing = added.get(doc);
  if (existing) return existing;
  const url = new URL(base, doc.baseURI);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  const pending = add(doc, url).then((ok) => {
    if (!ok) added.delete(doc);
    return ok;
  });
  added.set(doc, pending);
  return pending;
}
