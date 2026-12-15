import { describe, expect, test } from "vitest";
import { shouldDraw } from "./eligibility";

const server = "http://localhost:4310";
const shared = { mode: "shared" as const, siteUrls: ["http://localhost:4320", "https://*-myteam.vercel.app"] };

describe("描くかどうか（design-spec 6.1 状態、ADR-020、ADR-024）", () => {
  test("共有：サイトの URL に当てはまるページ（* でも）にだけ描く", () => {
    expect(shouldDraw(shared, "http://localhost:4320", server)).toBeNull();
    expect(shouldDraw(shared, "https://pr-1-myteam.vercel.app", server)).toBeNull();
    expect(shouldDraw(shared, "http://127.0.0.1:4320", server)).toBe("not-a-site-url");
    expect(shouldDraw(shared, "https://example.com", server)).toBe("not-a-site-url");
  });

  test("ローカル：その PC のオリジンにだけ描く", () => {
    const local = { mode: "local" as const, siteUrls: [] };
    for (const origin of ["http://localhost:5173", "https://127.0.0.1:8443", "http://[::1]:3000"])
      expect(shouldDraw(local, origin, server)).toBeNull();
    for (const origin of ["http://localhost.example.com", "http://127.0.0.1.nip.io", "https://example.com"])
      expect(shouldDraw(local, origin, server)).toBe("not-this-pc");
  });

  test("サーバー自身のページ（管理画面）には、どちらの動き方でも描かない", () => {
    expect(shouldDraw({ ...shared, siteUrls: [server] }, server, server)).toBe("server-itself");
    expect(shouldDraw({ mode: "local", siteUrls: [] }, server, server)).toBe("server-itself");
    // The same server under another of this PC's names.
    for (const origin of ["http://127.0.0.1:4310", "http://[::1]:4310"])
      expect(shouldDraw({ mode: "local", siteUrls: [] }, origin, server)).toBe("server-itself");
    expect(shouldDraw({ mode: "local", siteUrls: [] }, "http://127.0.0.1:4320", server)).toBeNull();
    expect(shouldDraw({ mode: "local", siteUrls: [] }, "https://localhost", "http://localhost")).toBeNull();
  });
});
