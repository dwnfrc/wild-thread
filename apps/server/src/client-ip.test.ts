import { describe, expect, test } from "bun:test";
import { clientAddress, rateLimitKeyOf, trustedProxyList } from "./client-ip";

describe("送り元のアドレス（TRUSTED_PROXIES）", () => {
  const none = trustedProxyList([]);
  const proxies = trustedProxyList(["172.17.0.1", "10.0.0.0/8", "fd00::/8"]);

  test("信頼するプロキシがなければ、X-Forwarded-For を見ずに接続の相手を使う", () => {
    expect(clientAddress("203.0.113.5", "198.51.100.1", none)).toBe("203.0.113.5");
    expect(clientAddress("::ffff:203.0.113.5", null, none)).toBe("203.0.113.5");
    expect(clientAddress(null, "198.51.100.1", none)).toBeNull();
  });

  test("相手が信頼するプロキシなら、右から見て最初の信頼しないアドレスを使う", () => {
    expect(clientAddress("172.17.0.1", "198.51.100.1", proxies)).toBe("198.51.100.1");
    expect(clientAddress("172.17.0.1", "1.1.1.1, 198.51.100.1, 10.0.0.7", proxies)).toBe("198.51.100.1");
    expect(clientAddress("::ffff:10.1.2.3", "198.51.100.1", proxies)).toBe("198.51.100.1");
    expect(clientAddress("fd00::1", "2001:db8::5", proxies)).toBe("2001:db8::5");
  });

  test("信頼しない相手の X-Forwarded-For は使わない。壊れた見出しや、全部がプロキシなら最後に信頼できたもの", () => {
    expect(clientAddress("203.0.113.5", "198.51.100.1", proxies)).toBe("203.0.113.5");
    expect(clientAddress("172.17.0.1", "not-an-ip", proxies)).toBe("172.17.0.1");
    expect(clientAddress("172.17.0.1", "10.0.0.8, 10.0.0.7", proxies)).toBe("10.0.0.8");
    expect(clientAddress("172.17.0.1", "", proxies)).toBe("172.17.0.1");
  });

  test("レート制限の数え方の単位: IPv4 はそのまま、IPv6 は /64", () => {
    expect(rateLimitKeyOf("203.0.113.5")).toBe("203.0.113.5");
    expect(rateLimitKeyOf("2001:db8:1:2:3:4:5:6")).toBe("2001:0db8:0001:0002::/64");
    expect(rateLimitKeyOf("2001:db8:1:2::9")).toBe(rateLimitKeyOf("2001:db8:1:2:ffff::1"));
    expect(rateLimitKeyOf("::1")).toBe("0000:0000:0000:0000::/64");
    expect(rateLimitKeyOf(null)).toBe("unknown");
  });
});
