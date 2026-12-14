import { describe, expect, test } from "vitest";
import { clearHash, hashWithout, readHash } from "./hash";

const id = "01A23FFE-E880-742E-B4A1-055B30C2237B";

describe("ハッシュ（02-01 の2章）", () => {
  test("スレッドの ID とログインのコードを読み、ID は小文字にそろえる", () => {
    expect(readHash(`#wild-thread=${id}&wild-thread-code=abc_DEF-1`)).toEqual({
      threadId: id.toLowerCase(),
      code: "abc_DEF-1",
    });
    expect(readHash("#wild-thread-code=abc")).toEqual({ threadId: null, code: "abc" });
    expect(readHash(`#wild-thread=${id}`)).toEqual({ threadId: id.toLowerCase(), code: null });
  });

  test("wild-thread のものがなければ null。UUID でない ID は読まない", () => {
    expect(readHash("")).toBeNull();
    expect(readHash("#faq")).toBeNull();
    expect(readHash("#wild-thread=../../etc")).toEqual({ threadId: null, code: null });
  });

  test("ページ自身のハッシュは、書かれたまま残す", () => {
    expect(hashWithout(`#wild-thread=${id}&wild-thread-code=x`)).toBe("");
    expect(hashWithout(`#tab=2&wild-thread-code=x`)).toBe("#tab=2");
    expect(hashWithout(`#section%201&wild-thread=${id}`)).toBe("#section%201");
    expect(hashWithout("#%E0%A4%A&wild-thread-code=x")).toBe("#%E0%A4%A");
  });

  test("<base href> のあるページでも、今のページの URL のまま消す", () => {
    const base = document.createElement("base");
    base.href = "https://cdn.example.net/";
    document.head.append(base);
    try {
      history.replaceState(null, "", `/docs#wild-thread-code=x`);
      clearHash();
      expect(location.href).toBe(`${location.origin}/docs`);
    } finally {
      base.remove();
    }
  });

  test("履歴の今の項目の URL からだけ消す（戻るで戻れる項目を増やさない）", () => {
    history.replaceState(null, "", `/pricing?plan=team#wild-thread=${id}&wild-thread-code=x`);
    const before = history.length;
    clearHash();
    expect(`${location.pathname}${location.search}${location.hash}`).toBe("/pricing?plan=team");
    expect(history.length).toBe(before);
  });
});
