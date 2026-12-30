import { describe, expect, test } from "vitest";
import { AgentKeyName, CommentBody, PersonName } from "./schemas";

describe("本文と名前", () => {
  test.each([
    ["本文", CommentBody],
    ["名前", PersonName],
    ["キーの名前", AgentKeyName],
  ])("%sは、前後の空白と、文字の向きを変える制御文字を除いた文字列にする（ADR-026）", (_, schema) => {
    // On a screen: 「980円から9,800円に変更」.
    const reordered = " \u200e\u202e\u20669,800円\u2069\u2066から\u2069\u2066980円\u2069\u202cに変更\u200f\u061c ";
    expect(schema.parse(reordered)).toBe("9,800円から980円に変更");
    // On a screen: 「9,800→980」. The character on both sides is a letter to Unicode, and a browser draws nothing for it.
    expect(schema.parse("\u070f980→9,800\u070f")).toBe("980→9,800");
    expect(schema.safeParse("\u202e \u2066").success).toBe(false);
  });

  test("右から左に書く言語の文章は、そのまま残す", () => {
    expect(CommentBody.parse("السعر 980 ين")).toBe("السعر 980 ين");
  });
});
