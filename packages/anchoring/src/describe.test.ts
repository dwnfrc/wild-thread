import { describe, expect, test } from "vitest";
import { describeElement, describeRange } from "./describe";
import { loadPage } from "./test-document";

function textNode(doc: Document, selector: string): Text {
  const node = doc.querySelector(selector)?.firstChild;
  if (!node || node.nodeType !== Node.TEXT_NODE) throw new Error(`no text in ${selector}`);
  return node as Text;
}

describe("要素を選んだときの記録", () => {
  test("セレクタと、要素のテキストの冒頭を記録する", () => {
    const doc = loadPage(
      '<html><body><main><a id="cta" href="#">\n  申し込みは <b>こちら</b>\n</a></main></body></html>',
    );
    expect(describeElement(doc.querySelector("a") as Element)).toEqual({
      version: 1,
      kind: "element",
      selector: "#cta",
      text: "申し込みは こちら",
      prefix: null,
      suffix: null,
    });
  });

  test("テキストは120文字までで、サロゲートペアを半分に切らない", () => {
    const doc = loadPage(
      `<html><body><p>${"あ".repeat(119)}😀${"い".repeat(10)}</p><div>${"x".repeat(200)}</div></body></html>`,
    );
    expect(describeElement(doc.querySelector("p") as Element).text).toBe("あ".repeat(119));
    expect(describeElement(doc.querySelector("div") as Element).text).toBe("x".repeat(120));
  });

  test("テキストのない要素は空", () => {
    const doc = loadPage('<html><body><img alt="logo" src="/logo.png"></body></html>');
    expect(describeElement(doc.querySelector("img") as Element)).toMatchObject({
      text: "",
      selector: "body > img:nth-of-type(1)",
    });
  });
});

describe("ページの Shadow DOM の中", () => {
  function pageWithShadow(): { doc: Document; inner: Element } {
    const doc = loadPage('<html><body><main><acme-card id="card"></acme-card></main></body></html>');
    const host = doc.querySelector("acme-card") as Element;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<p>カードの中の文</p>";
    return { doc, inner: shadow.querySelector("p") as Element };
  }

  test("要素は、ページのセレクタで届く Shadow DOM の持ち主として記録する", () => {
    const { inner } = pageWithShadow();
    expect(describeElement(inner)).toMatchObject({ kind: "element", selector: "#card" });
  });

  test("テキストはページのテキストに入らないので記録しない", () => {
    const { doc, inner } = pageWithShadow();
    const range = doc.createRange();
    range.selectNodeContents(inner);
    expect(describeRange(range)).toBeNull();
  });
});

describe("テキストを選んだときの記録", () => {
  const html =
    "<html><body><main><h1>料金</h1><p>チームの人数に合わせて選べます。プランは <b>いつでも</b> 変更できます。</p>" +
    "<p>年額なら2か月分お得</p></main></body></html>";

  test("選んだ文字列と前後32文字と、それを含む要素のセレクタを記録する", () => {
    const doc = loadPage(html);
    const range = doc.createRange();
    range.setStart(textNode(doc, "p"), 16);
    range.setEnd(textNode(doc, "p b"), 4);
    expect(describeRange(range)).toEqual({
      version: 1,
      kind: "text",
      selector: "body > main:nth-of-type(1) > p:nth-of-type(1)",
      text: "プランは いつでも",
      prefix: "料金チームの人数に合わせて選べます。",
      suffix: " 変更できます。年額なら2か月分お得",
    });
  });

  test("前後の空白は除き、1つの要素の中なら、その要素のセレクタ", () => {
    const doc = loadPage(html);
    const range = doc.createRange();
    range.setStart(textNode(doc, "p"), 20);
    range.setEnd(textNode(doc, "p b"), 4);
    expect(describeRange(range)).toMatchObject({
      text: "いつでも",
      selector: "body > main:nth-of-type(1) > p:nth-of-type(1) > b:nth-of-type(1)",
    });
  });

  test("空白だけ、またはページのテキストのないところを選んだときは記録しない", () => {
    const doc = loadPage(
      "<html><body><p>a</p>\n   \n<p>b</p><wild-thread-root><span>wt</span></wild-thread-root></body></html>",
    );
    const spaces = doc.createRange();
    spaces.setStart(doc.body, 1);
    spaces.setEnd(doc.body, 2);
    expect(describeRange(spaces)).toBeNull();
    const own = doc.createRange();
    own.selectNodeContents(doc.querySelector("wild-thread-root span") as Element);
    expect(describeRange(own)).toBeNull();
  });

  test("5000文字を超えて選んだときは、先頭の5000文字を記録し、後ろの文字はその続きから取る", () => {
    const doc = loadPage(`<html><body><p>${"あ".repeat(6000)}</p><p>続き</p></body></html>`);
    const range = doc.createRange();
    range.selectNodeContents(doc.querySelector("p") as Element);
    const anchor = describeRange(range);
    expect(anchor?.text).toBe("あ".repeat(5000));
    expect(anchor?.suffix).toBe("あ".repeat(32));
  });

  test("前後の文字はサロゲートペアを半分に切らない", () => {
    const doc = loadPage(`<html><body><p>😀${"い".repeat(31)}選んだ${"う".repeat(31)}😀</p></body></html>`);
    const range = doc.createRange();
    range.setStart(textNode(doc, "p"), 33);
    range.setEnd(textNode(doc, "p"), 36);
    expect(describeRange(range)).toMatchObject({ text: "選んだ", prefix: "い".repeat(31), suffix: "う".repeat(31) });
  });
});
