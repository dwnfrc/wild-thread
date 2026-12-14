import { afterEach, expect, test, vi } from "vitest";
import { loadFonts } from "./fonts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const css = '@font-face{font-family:"wt-inter";src:url(inter-latin-400-normal.woff2) format("woff2")}';

test("adds the faces once per document, with the files made absolute against where fonts.css was served", async () => {
  const fetchMock = vi.fn(async (_url: string | URL) => new Response(css));
  vi.stubGlobal("fetch", fetchMock);
  const doc = document.implementation.createHTMLDocument();
  const replace = vi.spyOn(CSSStyleSheet.prototype, "replace");
  expect(await loadFonts("http://localhost:4310/assets/fonts", doc)).toBe(true);
  expect(await loadFonts("http://localhost:4310/assets/fonts/", doc)).toBe(true);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://localhost:4310/assets/fonts/fonts.css");
  expect(replace.mock.calls[0]?.[0]).toContain("url(http://localhost:4310/assets/fonts/inter-latin-400-normal.woff2)");
  expect(doc.adoptedStyleSheets).toHaveLength(1);
});

test("when fonts.css cannot be read, the OS fonts stay, the reason goes to the console, and a later call tries again", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 404 })),
  );
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const doc = document.implementation.createHTMLDocument();
  expect(await loadFonts("http://localhost:4310/assets/fonts/", doc)).toBe(false);
  expect(doc.adoptedStyleSheets).toHaveLength(0);
  expect(warn).toHaveBeenCalledOnce();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(css)),
  );
  expect(await loadFonts("http://localhost:4310/assets/fonts/", doc)).toBe(true);
  expect(doc.adoptedStyleSheets).toHaveLength(1);
});

test("a base relative to the document (the admin's /assets/fonts/)", async () => {
  const fetchMock = vi.fn(async (_url: string | URL) => new Response(css));
  vi.stubGlobal("fetch", fetchMock);
  const doc = document.implementation.createHTMLDocument();
  expect(await loadFonts("/assets/fonts/", doc)).toBe(true);
  expect(String(fetchMock.mock.calls[0]?.[0])).toBe(new URL("/assets/fonts/fonts.css", doc.baseURI).href);
});
