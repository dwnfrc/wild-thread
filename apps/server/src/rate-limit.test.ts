import { describe, expect, test } from "bun:test";
import { RateLimiter } from "./rate-limit";

describe("RateLimiter", () => {
  test("どの長さの窓でも、上限の数までだけ通す", () => {
    const limiter = new RateLimiter(3, 60_000);
    expect([0, 10, 20].map((at) => limiter.take("a", at))).toEqual([true, true, true]);
    expect(limiter.take("a", 59_999)).toBe(false);
    expect(limiter.take("b", 59_999)).toBe(true);
    // The first hit leaves the window once a full minute has passed since it.
    expect(limiter.take("a", 60_000)).toBe(true);
    expect(limiter.take("a", 60_001)).toBe(false);
    expect(limiter.take("a", 60_011)).toBe(true);
  });

  test("次に数えられるまでの時間", () => {
    const limiter = new RateLimiter(2, 60_000);
    expect(limiter.waitMs("a", 0)).toBe(0);
    limiter.take("a", 1000);
    limiter.take("a", 5000);
    expect(limiter.waitMs("a", 10_000)).toBe(51_000);
    expect(limiter.waitMs("a", 61_000)).toBe(0);
  });

  test("断った要求は数えない", () => {
    const limiter = new RateLimiter(1, 1000);
    limiter.take("a", 0);
    for (let at = 1; at < 1000; at += 100) expect(limiter.take("a", at)).toBe(false);
    expect(limiter.take("a", 1000)).toBe(true);
  });

  test("窓の中に要求のなくなったキーを、窓ごとに1度捨てる", () => {
    const limiter = new RateLimiter(5, 1000);
    for (let i = 0; i < 50; i += 1) limiter.take(`ip-${i}`, 0);
    expect(limiter.size).toBe(50);
    limiter.take("late", 1500);
    expect(limiter.size).toBe(1);
  });
});
