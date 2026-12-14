import { afterEach, describe, expect, test, vi } from "vitest";
import { matchSiteUrl, normalizeSiteUrl } from "./site-url";

describe("サイトの URL の登録の形（design-spec 6.4）", () => {
  test.each([
    ["https://staging.example.com", "https://staging.example.com"],
    ["  https://staging.example.com/  ", "https://staging.example.com"],
    ["https://staging.example.com/pricing?plan=team#faq", "https://staging.example.com"],
    ["HTTPS://Staging.Example.COM:443/", "https://staging.example.com"],
    ["http://localhost:5173/", "http://localhost:5173"],
    ["http://[::1]:5173", "http://[::1]:5173"],
    ["https://*-myteam.vercel.app/x", "https://*-myteam.vercel.app"],
    ["https://*.example.com", "https://*.example.com"],
  ])("%s を %s として登録する", (input, stored) => {
    expect(normalizeSiteUrl(input)).toBe(stored);
  });

  test.each([
    "",
    "staging.example.com",
    "ftp://example.com",
    "file:///tmp/a.html",
    "chrome-extension://abc/",
    "https://user:pass@example.com",
    "https://preview.*.example.com",
    "https://a.b.*",
    "https://*.0.0.1",
    "https://exa mple.com",
  ])("%s は形が違う", (input) => {
    expect(normalizeSiteUrl(input)).toBeNull();
  });
});

describe("サイトの URL との照合（ADR-020）", () => {
  const urls = ["http://localhost:5173", "https://staging.example.com", "https://*-myteam.vercel.app"];

  test("スキーム、ホスト名、ポートが同じなら * なしで当てはまる", () => {
    expect(matchSiteUrl("http://localhost:5173", urls)).toBe("exact");
    expect(matchSiteUrl("https://staging.example.com", urls)).toBe("exact");
    expect(matchSiteUrl("https://staging.example.com:443", urls)).toBe("exact");
  });

  test("スキームかポートかホスト名が違えば当てはまらない", () => {
    expect(matchSiteUrl("http://staging.example.com", urls)).toBeNull();
    expect(matchSiteUrl("http://localhost:5174", urls)).toBeNull();
    expect(matchSiteUrl("http://127.0.0.1:5173", urls)).toBeNull();
    expect(matchSiteUrl("https://www.staging.example.com", urls)).toBeNull();
    expect(matchSiteUrl("https://staging.example.com.evil.example", urls)).toBeNull();
  });

  test("* はホスト名の先頭のラベルの中の1文字以上に当てはまる", () => {
    expect(matchSiteUrl("https://pr-12-myteam.vercel.app", urls)).toBe("wildcard");
    expect(matchSiteUrl("https://x-myteam.vercel.app", urls)).toBe("wildcard");
    expect(matchSiteUrl("https://-myteam.vercel.app", urls)).toBeNull();
    expect(matchSiteUrl("https://a.pr-12-myteam.vercel.app", urls)).toBeNull();
    expect(matchSiteUrl("https://pr-12-myteam.vercel.app.evil.example", urls)).toBeNull();
    expect(matchSiteUrl("https://pr-12-otherteam.vercel.app", urls)).toBeNull();
    expect(matchSiteUrl("http://pr-12-myteam.vercel.app", urls)).toBeNull();
  });

  test("* は正規表現として読まない", () => {
    expect(matchSiteUrl("https://pr-1.example.com", ["https://pr-*.example.com"])).toBe("wildcard");
    expect(matchSiteUrl("https://prX1.example.com", ["https://pr-*.example.com"])).toBeNull();
    expect(matchSiteUrl("https://ab.example.com", ["https://a*b.example.com"])).toBeNull();
    expect(matchSiteUrl("https://axb.example.com", ["https://a*b.example.com"])).toBe("wildcard");
  });

  test("* なしで当てはまる URL があれば、そちらを採る", () => {
    const both = ["https://*.example.com", "https://staging.example.com"];
    expect(matchSiteUrl("https://staging.example.com", both)).toBe("exact");
    expect(matchSiteUrl("https://preview.example.com", both)).toBe("wildcard");
  });

  test("オリジンとして読めないものは当てはまらない", () => {
    expect(matchSiteUrl("null", urls)).toBeNull();
    expect(matchSiteUrl("", urls)).toBeNull();
    expect(matchSiteUrl("file:///tmp/a.html", ["file:///tmp"])).toBeNull();
    expect(matchSiteUrl("https://staging.example.com", [])).toBeNull();
  });
});

// Chromium writes "*" in a hostname as "%2A" (Bun and Node keep it). The page side and the admin run there.
class ChromiumUrl extends URL {
  override get hostname() {
    return super.hostname.replaceAll("*", "%2A");
  }
  override get origin() {
    return super.origin.replaceAll("*", "%2A");
  }
}

describe("ブラウザの URL の読み方でも同じに扱う", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("Chromium の書き方（%2A）でも、* として照合し、登録の形も同じになる", () => {
    vi.stubGlobal("URL", ChromiumUrl);
    expect(new URL("https://*-myteam.vercel.app").hostname).toBe("%2A-myteam.vercel.app");
    expect(matchSiteUrl("https://pr-12-myteam.vercel.app", ["https://*-myteam.vercel.app"])).toBe("wildcard");
    expect(matchSiteUrl("https://pr-12-otherteam.vercel.app", ["https://*-myteam.vercel.app"])).toBeNull();
    expect(normalizeSiteUrl("https://*-myteam.vercel.app/x")).toBe("https://*-myteam.vercel.app");
    expect(normalizeSiteUrl("https://preview.*.example.com")).toBeNull();
  });

  test("* を含むオリジンのページは、どのサイトの URL にも当てはまらない", () => {
    expect(matchSiteUrl("https://*-myteam.vercel.app", ["https://*-myteam.vercel.app"])).toBeNull();
  });
});
