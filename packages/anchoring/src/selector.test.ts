import { describe, expect, test } from "vitest";
import { queryAnchorElement, selectorOf, tagOfSelector } from "./selector";
import { loadPage } from "./test-document";

function selectorFor(body: string, target: string): string {
  const doc = loadPage(`<html><body>${body}</body></html>`);
  const element = doc.querySelector(target);
  if (!element) throw new Error(`no ${target}`);
  const selector = selectorOf(element);
  expect(doc.querySelector(selector)).toBe(element);
  return selector;
}

describe("セレクタの作り方（ADR-010）", () => {
  test("タグ名と :nth-of-type() を body までつなぎ、クラス名は使わない", () => {
    const body = '<main class="x1"><p>a</p><div>b</div><p class="lead">c</p></main>';
    expect(selectorFor(body, ".lead")).toBe("body > main:nth-of-type(1) > p:nth-of-type(2)");
  });

  test("id があればそこで止める", () => {
    const body = '<main><section id="plans"><ul><li>a</li><li>b</li></ul></section></main>';
    expect(selectorFor(body, "li + li")).toBe("#plans > ul:nth-of-type(1) > li:nth-of-type(2)");
    expect(selectorFor(body, "#plans")).toBe("#plans");
  });

  test.each([
    ["ember1234", "数字が続く"],
    [":r1:", "React の useId"],
    ["«r2»", "React 19 の useId"],
    ["1st", "数字で始まる"],
  ])("自動で付けたように見える id（%s、%s）は使わない", (id) => {
    const body = `<div><span id="${id}">a</span></div>`;
    expect(selectorFor(body, "span")).toBe("body > div:nth-of-type(1) > span:nth-of-type(1)");
  });

  test("同じ id が先にあるときは、その id では見つからないので使わない", () => {
    const body = '<p id="dup">a</p><p id="dup">b</p>';
    expect(selectorFor(body, "p + p")).toBe("body > p:nth-of-type(2)");
  });

  test("制御文字を含む id と data-testid は、API の検査に通らないので使わない", () => {
    const body = '<div id="a\u0085b"><p data-testid="x\u0080">a</p></div>';
    expect(selectorFor(body, "p")).toBe("body > div:nth-of-type(1) > p:nth-of-type(1)");
  });

  test("記号を含む id はエスケープする", () => {
    expect(selectorFor('<p id="plan.a">a</p>', "p")).toBe("#plan\\.a");
  });

  test("ページの中で1つだけの data-testid があれば使う", () => {
    const body =
      '<div data-testid="price-card"><b>a</b></div><div data-testid="row"></div><div data-testid="row"></div>';
    expect(selectorFor(body, "b")).toBe('[data-testid="price-card"] > b:nth-of-type(1)');
    expect(selectorFor(body, "div:nth-of-type(3)")).toBe("body > div:nth-of-type(3)");
  });

  test("body 自身は body", () => {
    expect(selectorFor("<p>a</p>", "body")).toBe("body");
  });

  test("2000文字を超えるときは、body に近い側を落とす", () => {
    const depth = 120;
    const body = `${"<div>".repeat(depth)}<p>deep</p>${"</div>".repeat(depth)}`;
    const selector = selectorFor(body, "p");
    expect(selector.length).toBeLessThanOrEqual(2000);
    expect(selector.startsWith("body")).toBe(false);
    expect(selector.endsWith("div:nth-of-type(1) > p:nth-of-type(1)")).toBe(true);
  });
});

describe("記録したセレクタで探す", () => {
  test("読めないセレクタは、見つからないとして扱う", () => {
    const doc = loadPage("<html><body><p>a</p></body></html>");
    expect(queryAnchorElement(doc, "p:nth-of-type(")).toBeNull();
    expect(queryAnchorElement(doc, "p")).toBe(doc.querySelector("p"));
  });

  test.each([
    ["body > main:nth-of-type(1) > p:nth-of-type(2)", "p"],
    ["body", "body"],
    ["#plans > ul:nth-of-type(1)", "ul"],
    ["#plans", null],
    ['[data-testid="card"]', null],
  ])("%s の最後のタグ名は %s", (selector, tag) => {
    expect(tagOfSelector(selector)).toBe(tag);
  });
});
