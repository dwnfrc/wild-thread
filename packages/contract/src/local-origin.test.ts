import { describe, expect, test } from "vitest";
import { isLocalHost, localOriginOf } from "./local-origin";

describe("その PC のオリジン（ADR-024）", () => {
  test.each([
    ["http://localhost:5173", "http://localhost:5173"],
    ["https://localhost:5173", "https://localhost:5173"],
    ["http://localhost", "http://localhost"],
    ["http://127.0.0.1:4320", "http://127.0.0.1:4320"],
    ["http://[::1]:8080", "http://[::1]:8080"],
    ["HTTP://LOCALHOST:3000/path?q=1", "http://localhost:3000"],
  ])("%s はその PC のオリジン %s", (value, origin) => {
    expect(localOriginOf(value)).toBe(origin);
  });

  test.each([
    "http://localhost.example.com",
    "http://127.0.0.1.nip.io",
    "http://localhost.",
    "http://evil.example",
    "http://192.168.1.10:5173",
    "null",
    "",
    "file:///tmp/a.html",
    "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
    "ws://localhost:5173",
    "http://user:pw@localhost:5173",
  ])("%s はその PC のオリジンではない", (value) => {
    expect(localOriginOf(value)).toBeNull();
  });

  test.each(["localhost", "localhost:4310", "LOCALHOST:4310", "127.0.0.1:4310", "[::1]:4310", "localhost:80"])(
    "Host: %s は手元",
    (host) => {
      expect(isLocalHost(host)).toBe(true);
    },
  );

  test.each([
    "localhost.example.com",
    "127.0.0.1.nip.io:4310",
    "evil.example",
    "localhost/evil",
    "localhost@evil.example",
    "localhost#x",
    "",
    "[::2]:4310",
  ])("Host: %s は手元ではない", (host) => {
    expect(isLocalHost(host)).toBe(false);
  });
});
