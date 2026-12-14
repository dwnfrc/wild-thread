import { describe, expect, test } from "vitest";
import { dictionaries, pickLocale } from "./index";

describe("pickLocale (design-spec 1.2)", () => {
  test("the first Japanese or English in the browser's order wins", () => {
    expect(pickLocale(["ja-JP", "en-US"])).toBe("ja");
    expect(pickLocale(["en-GB", "ja"])).toBe("en");
    expect(pickLocale(["fr-FR", "ja", "en"])).toBe("ja");
    expect(pickLocale(["zh-Hant-TW", "EN"])).toBe("en");
  });

  test("English when neither is there", () => {
    expect(pickLocale(["fr", "de"])).toBe("en");
    expect(pickLocale([])).toBe("en");
  });
});

type Tree = { [key: string]: unknown };
const leaves = (tree: Tree, path: string[] = []): Array<[string, unknown]> =>
  Object.entries(tree).flatMap(([k, v]) =>
    v && typeof v === "object" && !Array.isArray(v) ? leaves(v as Tree, [...path, k]) : [[[...path, k].join("."), v]],
  );

test("English has a word for every Japanese one, of the same kind", () => {
  const ja = new Map(leaves(dictionaries.ja));
  const en = new Map(leaves(dictionaries.en));
  expect([...en.keys()]).toEqual([...ja.keys()]);
  for (const [key, value] of ja) {
    const other = en.get(key);
    expect(typeof other, key).toBe(typeof value);
    if (typeof value === "string") expect((other as string).length, key).toBeGreaterThan(0);
    if (typeof value === "function") expect((other as (...a: unknown[]) => unknown).length, key).toBe(value.length);
    if (Array.isArray(value)) expect((other as unknown[]).length, key).toBe(value.length);
  }
});
