// What the page's script does before anything is drawn: the pages wild-thread leaves alone (design-spec 6.1 状態).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { isFilePage } from "./eligibility";
import { start } from "./start";
import { readSite } from "./storage";

const server = "http://localhost:4310";
const answer = (json: unknown) =>
  new Response(JSON.stringify({ json, meta: [] }), { headers: { "content-type": "application/json" } });
const happyDom = () => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;

describe("何も出さないページ（design-spec 6.1）", () => {
  const page = location.href;
  beforeEach(() => {
    delete window.__wildThread;
    localStorage.clear();
  });
  afterEach(() => {
    happyDom().setURL(page);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("まだ「はじめる」をしていないサーバーでは、何も描かず、サーバーのことも覚えない", async () => {
    const fetch = vi.fn(async () =>
      answer({
        server: "wild-thread",
        version: "0.1.0",
        mode: "shared",
        projectName: null,
        needsSetup: true,
        siteUrls: [],
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    start({ server });
    await vi.waitFor(() =>
      expect(info).toHaveBeenCalledWith("[wild-thread] not shown: the server has not been set up yet"),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(document.querySelector("wild-thread-root")).toBeNull();
    // Offline later, this page must not draw from a memory of a server that was never set up.
    expect(readSite(server)).toBeNull();
  });

  test("ファイルを直接開いたページ（file://）では、サーバーに何も聞かずに止まる", async () => {
    happyDom().setURL("file:///home/me/site/index.html");
    expect(isFilePage()).toBe(true);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    start({ server });
    expect(info).toHaveBeenCalledWith(
      "[wild-thread] not shown: file:// pages are not supported; serve the page from a local server",
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetch).not.toHaveBeenCalled();
    expect(window.__wildThread).toBeUndefined();
    expect(document.querySelector("wild-thread-root")).toBeNull();
  });

  test("http と https のページは file:// ではない", () => {
    for (const href of ["http://localhost:5173/", "https://example.com/a"]) {
      happyDom().setURL(href);
      expect([href, isFilePage()]).toEqual([href, false]);
    }
  });
});
