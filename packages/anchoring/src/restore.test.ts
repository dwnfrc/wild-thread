import type { Anchor } from "@wild-thread/contract";
import { describe, expect, test, vi } from "vitest";
import { describeRange } from "./describe";
import { collectPageText } from "./page-text";
import { type Restored, restoreAnchor, restoreAnchors } from "./restore";
import { loadPage } from "./test-document";

const element = (selector: string, text: string): Anchor => ({
  version: 1,
  kind: "element",
  selector,
  text,
  prefix: null,
  suffix: null,
});
const quote = (selector: string, text: string, prefix = "", suffix = ""): Anchor => ({
  version: 1,
  kind: "text",
  selector,
  text,
  prefix,
  suffix,
});

/** The element a restore found, with the step that found it; fails when it found none. */
function foundElement(restored: Restored | undefined): { element: Element; via: string } {
  if (restored?.status !== "found" || restored.kind !== "element")
    throw new Error(`not an element: ${restored?.status}`);
  return { element: restored.element, via: restored.via };
}

describe("要素の復元", () => {
  test("テキストのない要素は、セレクタで見つかれば採用し、見つからなければ探しようがない", () => {
    const doc = loadPage('<html><body><img alt="" src="/a.png"></body></html>');
    const found = foundElement(restoreAnchors([element("body > img:nth-of-type(1)", "")], doc)[0]);
    expect(found.element).toBe(doc.querySelector("img"));
    expect(found.via).toBe("selector");
    expect(restoreAnchors([element("body > img:nth-of-type(2)", "")], doc)[0]).toEqual({ status: "lost" });
  });

  test("セレクタの要素のテキストが違えば、テキストで探す", () => {
    const doc = loadPage("<html><body><p>お知らせ</p><p>申し込みはこちら</p></body></html>");
    const found = foundElement(restoreAnchors([element("body > p:nth-of-type(1)", "申し込みはこちら")], doc)[0]);
    expect(found.element).toBe(doc.querySelector("p + p"));
    expect(found.via).toBe("exact");
  });

  test("同じテキストの要素が入れ子なら、記録した要素の名前のものを採る", () => {
    const doc = loadPage("<html><body><div><a href='/terms'><span>利用規約</span></a></div></body></html>");
    const named = restoreAnchors([element("body > section:nth-of-type(1) > a:nth-of-type(1)", "利用規約")], doc);
    expect(foundElement(named[0]).element).toBe(doc.querySelector("a"));
    // Without a tag name to go by, the innermost element.
    expect(foundElement(restoreAnchors([element("#gone", "利用規約")], doc)[0]).element).toBe(
      doc.querySelector("span"),
    );
  });

  test("文の途中にあるテキストは、要素のテキストの冒頭ではないので採らない", () => {
    const doc = loadPage("<html><body><p>ご利用の前に利用規約をお読みください。</p></body></html>");
    expect(restoreAnchors([element("#terms", "利用規約")], doc)[0]).toEqual({ status: "lost" });
  });

  test("同じテキストの要素がいくつかあれば、記録した名前、次にセレクタが指していた場所に近いものを採る", () => {
    const doc = loadPage(
      "<html><body><p>お問い合わせ</p><div><a>お問い合わせ</a></div><nav><a>ログイン</a><a>お問い合わせ</a></nav></body></html>",
    );
    const restored = restoreAnchors([element("body > nav:nth-of-type(1) > a:nth-of-type(1)", "お問い合わせ")], doc);
    const found = foundElement(restored[0]);
    expect(found.element).toBe(doc.querySelector("nav a + a"));
    expect(found.via).toBe("exact");
    // With the selector finding nothing, the first one with the recorded name.
    const gone = restoreAnchors([element("body > aside:nth-of-type(1) > a:nth-of-type(1)", "お問い合わせ")], doc);
    expect(foundElement(gone[0]).element).toBe(doc.querySelector("div > a"));
  });

  test("文言が少し変わった要素は、セレクタがずれていても近似一致で見つける", () => {
    const doc = loadPage(
      "<html><body><section><h2>料金のご案内</h2><h2>はじめての方へのご案内です</h2></section></body></html>",
    );
    const found = foundElement(restoreAnchors([element("#old", "はじめての方へのご案内")], doc)[0]);
    expect(found.element).toBe(doc.querySelector("h2 + h2"));
    expect(found.via).toBe("fuzzy");
  });

  test("要素のテキストの数字が変わったら、id で見つかる要素でも見つからない", () => {
    const doc = loadPage(
      '<html><body><table id="plan-table"><tr><td>年額</td><td>¥9,600</td></tr></table></body></html>',
    );
    expect(restoreAnchors([element("#plan-table", "年額¥9,800")], doc)[0]).toEqual({ status: "lost" });
  });
});

describe("テキストの復元", () => {
  test("空の引用は探せない", () => {
    loadPage("<html><body><p>a</p></body></html>");
    expect(restoreAnchor(quote("body > p:nth-of-type(1)", ""), collectPageText())).toEqual({ status: "lost" });
  });

  test("セレクタが読めなくても、テキストで探す", () => {
    const doc = loadPage("<html><body><p>年額なら2か月分お得</p></body></html>");
    expect(restoreAnchors([quote("p:nth-of-type(", "2か月分")], doc)[0]).toMatchObject({
      status: "found",
      via: "exact",
    });
  });

  test("同じ引用が並ぶときは、前後の文字が合うものを採る", () => {
    const doc = loadPage("<html><body><p>Aのプラン：詳しく見る</p><p>Bのプラン：詳しく見る</p></body></html>");
    const [restored] = restoreAnchors([quote("body > p:nth-of-type(1)", "詳しく見る", "Bのプラン：", "")], doc);
    expect(restored).toMatchObject({ status: "found", kind: "text", via: "exact" });
    if (restored?.status === "found" && restored.kind === "text") {
      expect(restored.range.startContainer.parentElement).toBe(doc.querySelector("p + p"));
    }
  });

  test("前後の文字がどちらも合わなければ、セレクタの要素の中のものを採る", () => {
    const doc = loadPage("<html><body><p>Aのプラン：詳しく見る</p><p>Bのプラン：詳しく見る</p></body></html>");
    const [restored] = restoreAnchors([quote("body > p:nth-of-type(2)", "詳しく見る", "Cの", "")], doc);
    expect(restored).toMatchObject({ status: "found", via: "selector" });
  });

  test("後ろの文字だけが残っていれば、それを手がかりに近似一致で探す", () => {
    const doc = loadPage("<html><body><p>無料で試せます。</p><p>今すぐ無料で試せます。登録は1分</p></body></html>");
    const [restored] = restoreAnchors([quote("#gone", "いますぐ無料で試せます。", "", "登録は1分")], doc);
    expect(restored).toMatchObject({ status: "found", kind: "text", via: "fuzzy" });
    if (restored?.status === "found" && restored.kind === "text") {
      // "いま" → "今" costs two edits whether the match starts at "今" or at the "。" before it.
      expect(restored.range.toString()).toMatch(/^。?今すぐ無料で試せます。$/);
    }
  });

  test.each([
    ["年額なら2か月分お得", "年額なら1か月分お得", "1文字だけ違う数字"],
    ["価格は¥980", "価格は¥9800です", "桁が増えた数字（完全一致の箇所の続きに数字がある）", "です"],
    ["価格は¥9800です", "価格は¥980です", "桁が減った数字"],
    ["2026年12月6日に公開しました", "2026年12月8日に公開しました", "長い引用の中の日付"],
  ])("数字が変わったら見つからない：%s → %s（%s）", (recorded, now, _, suffix = "") => {
    const doc = loadPage(`<html><body><p>${now}</p></body></html>`);
    expect(restoreAnchors([quote("body > p:nth-of-type(1)", recorded, "", suffix)], doc)[0]).toEqual({
      status: "lost",
    });
  });

  test("数字に隣り合う数字から選んだ引用も、変わっていないページでは見つかる", () => {
    const doc = loadPage(
      "<html><body><table><tr><td>3</td><td>10</td></tr></table><p>容量は100GBです</p></body></html>",
    );
    const cell = doc.createRange();
    cell.selectNodeContents(doc.querySelector("td") as Element);
    const part = doc.createRange();
    part.setStart(doc.querySelector("p")?.firstChild as Text, 4);
    part.setEnd(doc.querySelector("p")?.firstChild as Text, 6);
    const anchors = [describeRange(cell), describeRange(part)] as Anchor[];
    expect(anchors.map((a) => a.text)).toEqual(["3", "00"]);
    expect(restoreAnchors(anchors, doc).map((r) => r.status)).toEqual(["found", "found"]);

    const changed = loadPage(
      "<html><body><table><tr><td>3</td><td>20</td></tr></table><p>容量は200GBです</p></body></html>",
    );
    expect(restoreAnchors(anchors, changed).map((r) => r.status)).toEqual(["lost", "lost"]);
  });

  test.each([
    ["<p>980円のプランです</p>", "<p>1980円のプランです</p>", 0, 4, "ページの先頭"],
    ["<p>最新の版は 1.2</p>", "<p>最新の版は 1.23</p>", 6, 9, "ページの末尾"],
  ])("前後の文字がない端でも、数字が足されたら見つからない（%s → %s）", (before, after, from, to) => {
    const doc = loadPage(`<html><body>${before}</body></html>`);
    const range = doc.createRange();
    range.setStart(doc.querySelector("p")?.firstChild as Text, from);
    range.setEnd(doc.querySelector("p")?.firstChild as Text, to);
    const anchor = describeRange(range) as Anchor;
    expect(restoreAnchors([anchor], doc)[0]).toMatchObject({ status: "found" });
    expect(restoreAnchors([anchor], loadPage(`<html><body>${after}</body></html>`))[0]).toEqual({ status: "lost" });
  });

  test("33桁以上続く数字の中から選んだ引用も、変わっていないページでは見つかる", () => {
    const digits = "1234567890".repeat(5);
    const doc = loadPage(`<html><body><p>${digits}</p></body></html>`);
    const range = doc.createRange();
    range.setStart(doc.querySelector("p")?.firstChild as Text, 20);
    range.setEnd(doc.querySelector("p")?.firstChild as Text, 22);
    const anchor = describeRange(range) as Anchor;
    expect(anchor.text).toBe("12");
    expect(restoreAnchors([anchor], doc)[0]).toMatchObject({ status: "found", via: "selector" });
  });

  test("漢数字は数字として扱わないので、ふつうの語の言い換えは近似一致で見つかる", () => {
    const doc = loadPage("<html><body><p>チームのみんなとともに書けます</p></body></html>");
    expect(restoreAnchors([quote("body > p:nth-of-type(1)", "チームのみんなと一緒に書けます")], doc)[0]).toMatchObject({
      status: "found",
      via: "fuzzy",
    });
  });

  test("全角と半角の違いだけなら、同じ数字として扱う", () => {
    const doc = loadPage("<html><body><p>年額なら２か月分おトク</p></body></html>");
    expect(restoreAnchors([quote("body > p:nth-of-type(1)", "年額なら2か月分お得")], doc)[0]).toMatchObject({
      status: "found",
      via: "fuzzy",
    });
  });

  test("似ている度合いが閾値を超えて離れたら見つからない", () => {
    const doc = loadPage("<html><body><p>チームのメモを、ひとつの場所に集めましょう</p></body></html>");
    expect(restoreAnchors([quote("body > p:nth-of-type(1)", "チームの知識を一か所に")], doc)[0]).toEqual({
      status: "lost",
    });
  });
});

describe("ページのテキストの収集（ADR-010）", () => {
  test("スレッドがいくつあっても、TreeWalker で1回だけ集める", () => {
    const doc = loadPage("<html><body><p>一つ目</p><p>二つ目</p></body></html>");
    const walker = vi.spyOn(doc, "createTreeWalker");
    const restored = restoreAnchors(
      [element("#a", "一つ目"), element("#b", "二つ目"), quote("#c", "ほかの文"), quote("#d", "つ目")],
      doc,
    );
    expect(restored.map((r) => r.status)).toEqual(["found", "found", "lost", "found"]);
    expect(walker).toHaveBeenCalledTimes(1);
    walker.mockRestore();
  });
});
