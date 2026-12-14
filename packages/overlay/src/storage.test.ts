import { afterEach, describe, expect, test, vi } from "vitest";
import { forgetToken, readSite, readToken, rememberSite, rememberToken } from "./storage";

const server = "http://localhost:4310";
const key = `wild-thread:${server}`;
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("ページのオリジンの localStorage（ADR-005、02-01 の2章）", () => {
  test("サーバーごとのキーに、トークンと site.check の答えを置く", () => {
    rememberSite(server, { mode: "shared", siteUrls: ["http://localhost:4320"] });
    rememberToken(server, { value: "t", expiresAt: "2099-01-01T00:00:00Z" });
    expect(JSON.parse(localStorage.getItem(key) ?? "")).toEqual({
      site: { mode: "shared", siteUrls: ["http://localhost:4320"] },
      token: { value: "t", expiresAt: "2099-01-01T00:00:00Z" },
    });
    expect(readSite(server)).toEqual({ mode: "shared", siteUrls: ["http://localhost:4320"] });
    expect(readToken(server)).toBe("t");
    expect(readToken("http://other.example")).toBeNull();
  });

  test("引き換えたときの期限を過ぎても捨てない（使っていればサーバーが延ばす。決めるのはサーバー）", () => {
    rememberToken(server, { value: "t", expiresAt: "2020-01-01T00:00:00Z" });
    expect(readToken(server)).toBe("t");
  });

  test("トークンを捨てても、覚えた一覧は残す", () => {
    rememberSite(server, { mode: "local", siteUrls: [] });
    rememberToken(server, { value: "t", expiresAt: "2099-01-01T00:00:00Z" });
    forgetToken(server);
    expect(JSON.parse(localStorage.getItem(key) ?? "")).toEqual({ site: { mode: "local", siteUrls: [] } });
  });

  test("トークンを捨てる。何も残らなければキーごと消す", () => {
    rememberToken(server, { value: "t", expiresAt: "2099-01-01T00:00:00Z" });
    forgetToken(server);
    expect(localStorage.getItem(key)).toBeNull();
  });

  test("壊れた値や形の違う値は、ないものとして読む", () => {
    localStorage.setItem(key, "{not json");
    expect(readSite(server)).toBeNull();
    localStorage.setItem(key, JSON.stringify({ site: { mode: "x", siteUrls: [] }, token: { value: 1 } }));
    expect(readSite(server)).toBeNull();
    expect(readToken(server)).toBeNull();
  });

  test("localStorage が使えないページでも例外を出さない", () => {
    const denied = () => {
      throw new Error("denied");
    };
    vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied });
    expect(() => rememberToken(server, { value: "t", expiresAt: "2099-01-01T00:00:00Z" })).not.toThrow();
    // Kept for this page view, so that the sign-in that just happened holds.
    expect(readToken(server)).toBe("t");
    expect(readSite(server)).toBeNull();
    forgetToken(server);
    expect(readToken(server)).toBeNull();
  });
});
