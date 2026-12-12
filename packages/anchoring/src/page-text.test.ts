import { describe, expect, test } from "vitest";
import { collectPageText } from "./page-text";
import { loadPage } from "./test-document";

describe("ページのテキスト（ADR-010）", () => {
  test("body のテキストを文書の順につなぎ、空白の並びを1つの空白にする", () => {
    loadPage(
      "<html><head><title>t</title></head><body>\n  <h1>見出し</h1>\n\t<p>本文の <b>太字</b>\n と 続き</p>\n</body></html>",
    );
    expect(collectPageText().text).toBe("見出し 本文の 太字 と 続き ");
  });

  test("script、style、noscript、template と wild-thread 自身の表示は入れない", () => {
    loadPage(
      "<html><body><p>前</p><script>var a = 1;</script><style>p{}</style><noscript>no</noscript>" +
        "<template><p>tpl</p></template><wild-thread-root><span>wt</span></wild-thread-root><p>後</p></body></html>",
    );
    expect(collectPageText().text).toBe("前後");
  });

  test("要素のテキストの場所は、前後の空白を除いて返す", () => {
    const doc = loadPage("<html><body><p>前</p><ul>\n  <li> 一つ目 </li>\n</ul><p>後</p></body></html>");
    const page = collectPageText(doc);
    const span = page.spanOf(doc.querySelector("ul") as Element);
    expect(span && page.text.slice(span.start, span.end)).toBe("一つ目");
    expect(page.spanOf(doc.body)).toEqual({ start: 0, end: page.text.length });
  });

  test("テキストのない要素は空の場所、body の外の要素と、ページのテキストに入らない要素は null", () => {
    const doc = loadPage("<html><head><title>t</title></head><body><p>a</p><img alt=''><p>b</p></body></html>");
    const page = collectPageText(doc);
    expect(page.spanOf(doc.querySelector("img") as Element)).toEqual({ start: 1, end: 1 });
    expect(page.spanOf(doc.querySelector("title") as Element)).toBeNull();
    loadPage("<html><body><wild-thread-root><span>wt</span></wild-thread-root><p>a</p></body></html>");
    expect(collectPageText().spanOf(document.querySelector("wild-thread-root span") as Element)).toBeNull();
    expect(page.headOf(doc.querySelector("title") as Element)).toBe("");
  });

  test("DOM の範囲とテキストの場所を行き来できる", () => {
    const doc = loadPage("<html><body><p>hello <b>big</b>   world</p></body></html>");
    const page = collectPageText(doc);
    const range = page.rangeOf(6, 9);
    expect(range.toString()).toBe("big");
    expect(page.spanOfRange(range)).toEqual({ start: 6, end: 9 });

    // Boundaries between nodes, as a selection of whole elements gives them.
    const p = doc.querySelector("p") as Element;
    const whole = doc.createRange();
    whole.setStart(p, 1);
    whole.setEnd(p, 2);
    expect(page.spanOfRange(whole)).toEqual({ start: 6, end: 9 });
    const all = doc.createRange();
    all.selectNodeContents(doc.body);
    expect(page.spanOfRange(all)).toEqual({ start: 0, end: page.text.length });
  });

  test("body のない文書は空", () => {
    const doc = document.implementation.createDocument(null, "root", null);
    expect(collectPageText(doc).text).toBe("");
  });
});
