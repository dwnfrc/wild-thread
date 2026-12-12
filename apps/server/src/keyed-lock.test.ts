import { describe, expect, test } from "bun:test";
import { KeyedLock } from "./keyed-lock";

describe("KeyedLock", () => {
  test("同じキーは順に、別のキーは並んで走らせ、失敗しても次を止めない", async () => {
    const lock = new KeyedLock();
    const events: string[] = [];
    const step =
      (name: string, ms: number, fail = false) =>
      async () => {
        events.push(`${name} start`);
        await Bun.sleep(ms);
        events.push(`${name} end`);
        if (fail) throw new Error(name);
        return name;
      };
    const results = await Promise.allSettled([
      lock.run("a", step("a1", 20, true)),
      lock.run("a", step("a2", 1)),
      lock.run("b", step("b1", 5)),
    ]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
    expect(events.indexOf("a2 start")).toBeGreaterThan(events.indexOf("a1 end"));
    expect(events.indexOf("b1 start")).toBeLessThan(events.indexOf("a1 end"));
  });
});
