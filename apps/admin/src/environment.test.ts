import { describe, expect, test } from "vitest";
import { environmentFrom, environmentsOf, pageUrl, pickEnvironment, wantsLoginCode } from "./environment";

const siteUrls = ["http://localhost:5173", "https://staging.example.com", "https://*-myteam.vercel.app"];
const admin = "http://localhost:4310";

describe("開く環境（design-spec 6.3）", () => {
  test("選べるのは * を含まないサイトの URL だけ", () => {
    expect(environmentsOf(siteUrls)).toEqual(["http://localhost:5173", "https://staging.example.com"]);
  });

  test("覚えたものがまだあればそれ、なければ先頭。ページから開いたときはそのページ", () => {
    const options = environmentsOf(siteUrls);
    expect(pickEnvironment(options, "https://staging.example.com", null)).toBe("https://staging.example.com");
    expect(pickEnvironment(options, "https://removed.example.com", null)).toBe("http://localhost:5173");
    expect(pickEnvironment(options, null, null)).toBe("http://localhost:5173");
    expect(pickEnvironment([], null, null)).toBeNull();
    expect(pickEnvironment(options, "https://staging.example.com", "http://localhost:5173")).toBe(
      "http://localhost:5173",
    );
  });

  test("共有：* なしで当てはまればそのサイトの URL、* だけならこのときだけのそのオリジン、当てはまらなければ使わない", () => {
    expect(environmentFrom("https://staging.example.com", "shared", siteUrls, admin)).toEqual({
      url: "https://staging.example.com",
      temporary: false,
      register: false,
    });
    expect(environmentFrom("https://pr-128-myteam.vercel.app", "shared", siteUrls, admin)).toEqual({
      url: "https://pr-128-myteam.vercel.app",
      temporary: true,
      register: false,
    });
    expect(environmentFrom("https://evil.example", "shared", siteUrls, admin)).toBeNull();
    expect(environmentFrom("not a url", "shared", siteUrls, admin)).toBeNull();
    expect(environmentFrom(null, "shared", siteUrls, admin)).toBeNull();
  });

  test("ローカル：その PC のオリジンなら使い、まだなければサイトの URL に加える（ADR-024）", () => {
    expect(environmentFrom("http://localhost:5173", "local", ["http://localhost:5173"], admin)).toEqual({
      url: "http://localhost:5173",
      temporary: false,
      register: false,
    });
    expect(environmentFrom("http://127.0.0.1:3000", "local", ["http://localhost:5173"], admin)).toEqual({
      url: "http://127.0.0.1:3000",
      temporary: false,
      register: true,
    });
    expect(environmentFrom("http://localhost.example.com", "local", [], admin)).toBeNull();
    // The admin itself is not a page to comment on.
    expect(environmentFrom(admin, "local", [], admin)).toBeNull();
  });
});

describe("「ページで開く」の URL（02-01 の7章）", () => {
  test("開く環境にページのパスとスレッドを付ける", () => {
    expect(pageUrl("https://staging.example.com", "/pricing", "t1")).toBe(
      "https://staging.example.com/pricing#wild-thread=t1",
    );
  });

  test("ほかのオリジンに出るパスでは開かない", () => {
    expect(pageUrl("https://staging.example.com", "//evil.example/", "t1")).toBeNull();
    expect(pageUrl("https://staging.example.com", "https://evil.example/", "t1")).toBeNull();
    // Stays on the site: "@" in a path is just a character there.
    expect(pageUrl("https://staging.example.com", "/@evil.example/", "t1")).toBe(
      "https://staging.example.com/@evil.example/#wild-thread=t1",
    );
  });

  test("コードを付けるのは共有で、* なしで当てはまるときだけ（ADR-020、ADR-024）", () => {
    expect(wantsLoginCode("shared", "https://staging.example.com", siteUrls)).toBe(true);
    expect(wantsLoginCode("shared", "https://pr-128-myteam.vercel.app", siteUrls)).toBe(false);
    expect(wantsLoginCode("local", "http://localhost:5173", ["http://localhost:5173"])).toBe(false);
  });
});
