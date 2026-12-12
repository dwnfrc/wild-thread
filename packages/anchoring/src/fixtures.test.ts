/// <reference types="vite/client" />
// Before-and-after pairs of pages (02-01, section 10): an anchor recorded on the page before a change is restored on
// the page after it, or reported as not found.
import type { Anchor } from "@wild-thread/contract";
import { describe, expect, test } from "vitest";
import { demoThreads } from "../../../apps/server/src/db/demo-data";
import { describeElement, describeRange } from "./describe";
import { collectPageText } from "./page-text";
import { type Restored, restoreAnchors } from "./restore";
import { loadPage } from "./test-document";

const pages = import.meta.glob<string>(["../fixtures/*/*.html", "../../../fixtures/host-site/pages/*.html"], {
  query: "?raw",
  import: "default",
  eager: true,
});

function page(path: string): Document {
  const html = pages[path];
  if (html === undefined) throw new Error(`no fixture ${path}`);
  return loadPage(html);
}

/** What a reviewer chose on the page before: an element, or a quote inside an element. */
type Choice = { element: string } | { within: string; quote: string };
/** Where the anchor should land on the page after: the element, the quote inside an element, or nowhere. */
type Expected = { element: string } | { within: string; quote: string } | "lost";

function record(doc: Document, choice: Choice): Anchor {
  if ("element" in choice) return describeElement(must(doc.querySelector(choice.element), choice.element));
  const range = quoteRange(doc, choice.within, choice.quote);
  const anchor = describeRange(range);
  if (!anchor) throw new Error(`nothing recorded for ${choice.quote}`);
  return anchor;
}

function quoteRange(doc: Document, within: string, quote: string): Range {
  const text = collectPageText(doc);
  const span = text.spanOf(must(doc.querySelector(within), within));
  const at = span ? text.text.indexOf(quote, span.start) : -1;
  if (!span || at < 0 || at + quote.length > span.end) throw new Error(`no "${quote}" in ${within}`);
  return text.rangeOf(at, at + quote.length);
}

function must<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`not found: ${what}`);
  return value;
}

function expectRestored(doc: Document, restored: Restored, expected: Expected) {
  if (expected === "lost") {
    expect(restored.status).toBe("lost");
    return;
  }
  if ("element" in expected) {
    expect(restored).toMatchObject({ status: "found", kind: "element" });
    if (restored.status === "found" && restored.kind === "element") {
      expect(restored.element).toBe(doc.querySelector(expected.element));
    }
    return;
  }
  expect(restored).toMatchObject({ status: "found", kind: "text" });
  if (restored.status === "found" && restored.kind === "text") {
    expect(restored.range.toString()).toBe(expected.quote);
    const holder = must(doc.querySelector(expected.within), expected.within);
    expect(holder.contains(restored.range.commonAncestorContainer)).toBe(true);
  }
}

type Case = { name: string; choice: Choice; expected: Expected; via?: string };

const pairs: { name: string; dir: string; cases: Case[] }[] = [
  {
    name: "文言の小さな変更",
    dir: "wording-small",
    cases: [
      {
        name: "要素（見出し）の文言が少し変わった",
        choice: { element: "#hero-title" },
        expected: { element: "#hero-title" },
        via: "fuzzy",
      },
      {
        name: "テキストに字が足された",
        choice: { within: "ul > li:nth-of-type(1)", quote: "開いたらすぐに書き始められるエディタ。" },
        expected: { within: "ul > li:nth-of-type(1)", quote: "開いたらすぐに書き始められるエディターです。" },
        via: "fuzzy",
      },
      {
        name: "テキストの助詞が変わった",
        choice: { within: "#hero-title + p", quote: "チームのメモをひとつの場所で書いて" },
        expected: { within: "#hero-title + p", quote: "チームのメモをひとつの場所に書いて" },
        via: "fuzzy",
      },
      {
        name: "変わっていないテキストはセレクタで当たる",
        choice: { within: "ul > li:nth-of-type(2)", quote: "まとめて検索できます" },
        expected: { within: "ul > li:nth-of-type(2)", quote: "まとめて検索できます" },
        via: "selector",
      },
    ],
  },
  {
    name: "要素の追加",
    dir: "element-added",
    cases: [
      {
        name: "前に足されたリンクで順番がずれた要素",
        choice: { element: "footer a:nth-of-type(3)" },
        expected: { element: 'footer a[href="/terms"]' },
        via: "exact",
      },
      {
        name: "前に項目が足されたリストのテキスト",
        choice: { within: "ul > li:nth-of-type(2)", quote: "まとめて検索できます" },
        expected: { within: "ul > li:nth-of-type(3)", quote: "まとめて検索できます" },
        via: "exact",
      },
      {
        name: "前に節が足された見出し",
        choice: { element: "main > section:nth-of-type(2) > h2" },
        expected: { element: "main > section:nth-of-type(3) > h2" },
        via: "exact",
      },
      {
        name: "囲みの要素が足された記事",
        choice: { element: "main > section:nth-of-type(3) > article:nth-of-type(2)" },
        expected: { element: ".cases > article:nth-of-type(2)" },
        via: "exact",
      },
      {
        name: "id のある要素",
        choice: { element: "#hero-title" },
        expected: { element: "#hero-title" },
        via: "selector",
      },
    ],
  },
  {
    name: "並べ替え",
    dir: "reordered",
    cases: [
      {
        name: "順番が変わった項目",
        choice: { element: "ul > li:nth-of-type(3)" },
        expected: { element: "ul > li:nth-of-type(1)" },
        via: "exact",
      },
      {
        name: "同じテキストが2つあるとき、前後の文字で見分ける",
        choice: { within: "article:nth-of-type(2) > a", quote: "詳しく見る" },
        expected: { within: 'a[href="/cases/b"]', quote: "詳しく見る" },
        via: "exact",
      },
      {
        name: "並べ替えたリンク",
        choice: { element: "footer a:nth-of-type(1)" },
        expected: { element: 'footer a[href="/privacy"]' },
        via: "exact",
      },
    ],
  },
  {
    name: "テキストの削除",
    dir: "text-deleted",
    cases: [
      { name: "消えた項目", choice: { element: "ul > li:nth-of-type(3)" }, expected: "lost" },
      {
        name: "消えた文",
        choice: { within: "#hero-title + p", quote: "Acme Notes なら、チームのメモをひとつの場所で書いて" },
        expected: "lost",
      },
      { name: "消えた記事", choice: { element: "article:nth-of-type(2)" }, expected: "lost" },
      {
        name: "残った項目は当たる",
        choice: { element: "ul > li:nth-of-type(2)" },
        expected: { element: "ul > li:nth-of-type(2)" },
        via: "selector",
      },
    ],
  },
  {
    name: "構造と文言の両方の大きな変更",
    dir: "large-change",
    cases: [
      { name: "見出し", choice: { element: "#hero-title" }, expected: "lost" },
      {
        name: "説明の文",
        choice: { within: "#hero-title + p", quote: "チームのメモをひとつの場所で書いて、すぐに共有できます。" },
        expected: "lost",
      },
      { name: "特長の項目", choice: { element: "ul > li:nth-of-type(2)" }, expected: "lost" },
      { name: "ナビゲーションのリンク", choice: { element: "nav > a:nth-of-type(2)" }, expected: "lost" },
    ],
  },
];

describe.each(pairs)("$name（$dir）", ({ dir, cases }) => {
  test.each(cases)("$name", ({ choice, expected, via }) => {
    // The anchor goes through JSON, as it does through the API.
    const anchor = JSON.parse(JSON.stringify(record(page(`../fixtures/${dir}/before.html`), choice))) as Anchor;
    const after = page(`../fixtures/${dir}/after.html`);
    const [restored] = restoreAnchors([anchor], after);
    expectRestored(after, restored as Restored, expected);
    if (via) expect(restored).toMatchObject({ via });
  });

  test("変わる前のページでは、どれもそのまま当たる", () => {
    const before = page(`../fixtures/${dir}/before.html`);
    const anchors = cases.map(({ choice }) => record(before, choice));
    for (const restored of restoreAnchors(anchors, before)) {
      expect(restored).toMatchObject({ status: "found", via: "selector" });
    }
  });
});

// The demo data (design-spec 8) on the fictional site: the anchors the seed stores are those recorded on the pages
// before they were fixed, and they get the seed's statuses on fixtures/host-site as it is now.
const demoChoices: Record<string, Choice> = {
  申し込みはこちら: { element: "#cta-standard" },
  "フリースタンダードチーム メンバー3人10人無制限 ノート100件無制限無制限 年額¥0¥9,800¥24,000": {
    element: "#plan-table",
  },
  年額なら2か月分お得: { within: ".host-save", quote: "年額なら2か月分お得" },
  "チームのメモを、ひとつに": { element: "#hero-title" },
  "3つの特長": { within: ".host-features > h2", quote: "3つの特長" },
  利用規約: { element: "footer a:nth-of-type(3)" },
};

const demoPages = {
  "/pricing": { before: "../fixtures/demo-pricing/before.html", now: "../../../fixtures/host-site/pages/pricing.html" },
  "/": { before: "../fixtures/demo-top/before.html", now: "../../../fixtures/host-site/pages/index.html" },
} as const;

const demo = demoThreads.map((thread) => {
  const choice = demoChoices[thread.anchor.text];
  const pages = demoPages[thread.pagePath as keyof typeof demoPages];
  if (!choice || !pages) throw new Error(`no choice or page for the demo thread on "${thread.anchor.text}"`);
  return { anchor: { version: 1 as const, ...thread.anchor }, status: thread.anchorStatus, choice, pages };
});

describe("デモデータ（design-spec 8）", () => {
  test.each(demo)("$anchor.text は、直す前のページでデモデータと同じに記録される", ({ choice, anchor, pages }) => {
    expect(record(page(pages.before), choice)).toEqual(anchor);
  });

  test.each(demo)("$anchor.text は、今の架空の対象ページで $status になる", ({ anchor, status, pages }) => {
    const [restored] = restoreAnchors([anchor], page(pages.now));
    expect(restored?.status).toBe(status);
  });

  test("年額なら2か月分お得 → 1か月分は、似ていても数字が違うので見つからない", () => {
    const fixed = demo.find((thread) => thread.anchor.text === "年額なら2か月分お得");
    if (!fixed) throw new Error("the demo data has no thread on 年額なら2か月分お得");
    const now = page(fixed.pages.now);
    expect(collectPageText(now).text).toContain(" 年額なら1か月分お得 フリー ");
    expect(restoreAnchors([fixed.anchor], now)[0]).toEqual({ status: "lost" });
  });
});
