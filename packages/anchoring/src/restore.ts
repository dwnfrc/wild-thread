// Restoring an anchor on the page as it is now (ADR-010): (1) the selector, (2) an exact match of the text,
// (3) an approximate match, (4) not found.
import type { Anchor } from "@wild-thread/contract";
import { collectPageText, type PageText, type Span } from "./page-text";
import { queryAnchorElement, tagOfSelector } from "./selector";
import { findApproximate, isSimilar, numbersMatcher } from "./similarity";

/** Which step found the place: the selector, an exact match of the text, or an approximate one. */
export type RestoredVia = "selector" | "exact" | "fuzzy";

export type Restored =
  | { status: "found"; kind: "element"; element: Element; via: RestoredVia }
  | { status: "found"; kind: "text"; range: Range; via: RestoredVia }
  | { status: "lost" };

const lost: Restored = { status: "lost" };

/** Restores every anchor of a page from one collection of the page text (ADR-010). */
export function restoreAnchors(anchors: readonly Anchor[], doc: Document = document): Restored[] {
  const page = collectPageText(doc);
  return anchors.map((anchor) => restoreAnchor(anchor, page));
}

export function restoreAnchor(anchor: Anchor, page: PageText): Restored {
  const target = queryAnchorElement(page.doc, anchor.selector);
  return anchor.kind === "element" ? restoreElement(anchor, page, target) : restoreText(anchor, page, target);
}

function restoreText(anchor: Anchor, page: PageText, target: Element | null): Restored {
  const quote = anchor.text;
  if (quote.length === 0) return lost;
  const { text } = page;
  const targetSpan = target ? page.spanOf(target) : null;
  const expected = contextLocation(text, anchor) ?? targetSpan?.start ?? 0;
  const found = (start: number, end: number, via: RestoredVia): Restored => {
    const span = page.trim(start, end);
    if (span.start === span.end) return lost;
    return { status: "found", kind: "text", range: page.rangeOf(span.start, span.end), via };
  };

  const at = bestOccurrence(text, anchor, targetSpan, expected);
  if (at !== null) return found(at, at + quote.length, within(targetSpan, at, quote.length) ? "selector" : "exact");
  const match = findApproximate(text, quote, expected);
  if (match && numbersMatcher(anchor)(text, match.start, match.end)) return found(match.start, match.end, "fuzzy");
  return lost;
}

/** Where the quote should start judging by its context: after the prefix, or before the suffix. */
function contextLocation(text: string, anchor: Anchor): number | null {
  if (anchor.prefix) {
    const at = text.indexOf(anchor.prefix);
    if (at >= 0) return at + anchor.prefix.length;
  }
  if (anchor.suffix) {
    const at = text.indexOf(anchor.suffix);
    if (at >= 0) return Math.max(0, at - anchor.text.length);
  }
  return null;
}

const within = (span: Span | null, at: number, length: number) =>
  span !== null && at >= span.start && at + length <= span.end;

/**
 * The exact occurrence of the quote (ADR-010, steps 1 and 2) whose surroundings agree most with the recorded prefix
 * and suffix. Among equals, one inside the element the selector finds wins, then the one nearest `expected`. The
 * context ranks first because, when a page reorders repeated text, the selector points at another copy of it.
 */
function bestOccurrence(text: string, anchor: Anchor, targetSpan: Span | null, expected: number): number | null {
  const quote = anchor.text;
  const prefix = anchor.prefix ?? "";
  const suffix = anchor.suffix ?? "";
  const sameNumbers = numbersMatcher(anchor);
  let best: { at: number; rank: number[] } | null = null;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    if (!sameNumbers(text, at, at + quote.length)) continue;
    const before = text.slice(Math.max(0, at - prefix.length), at);
    const after = text.slice(at + quote.length, at + quote.length + suffix.length);
    const rank = [
      commonSuffixLength(prefix, before) + commonPrefixLength(suffix, after),
      within(targetSpan, at, quote.length) ? 1 : 0,
      -Math.abs(at - expected),
    ];
    if (!best || isAhead(rank, best.rank)) best = { at, rank };
  }
  return best?.at ?? null;
}

function isAhead(rank: number[], other: number[]): boolean {
  for (let i = 0; i < rank.length; i++) {
    if (rank[i] !== other[i]) return (rank[i] as number) > (other[i] as number);
  }
  return false;
}

function commonPrefixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

function commonSuffixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function restoreElement(anchor: Anchor, page: PageText, target: Element | null): Restored {
  const head = anchor.text;
  const found = (element: Element, via: RestoredVia): Restored => ({ status: "found", kind: "element", element, via });
  if (target && page.headOf(target) === head) return found(target, "selector");
  if (head.length === 0) return lost;

  const { text } = page;
  const tag = tagOfSelector(anchor.selector);
  const expected = (target && page.spanOf(target)?.start) ?? 0;

  let best: { element: Element; score: number } | null = null;
  for (let at = text.indexOf(head); at >= 0; at = text.indexOf(head, at + 1)) {
    const element = elementWithHead(page, at, at + head.length, tag, (candidate) => candidate === head, true);
    if (!element) continue;
    // Prefer the recorded tag name, then the place nearest where the selector points.
    const score = (element.localName === tag ? 0 : text.length + 1) + Math.abs(at - expected);
    if (!best || score < best.score) best = { element, score };
  }
  if (best) return found(best.element, "exact");

  const match = findApproximate(text, head, expected);
  const element =
    match && elementWithHead(page, match.start, match.end, tag, (candidate) => isSimilar(head, candidate), false);
  return element ? found(element, "fuzzy") : lost;
}

/**
 * The element whose leading text is the match at `text[start, end)`: the innermost element holding the match, or one
 * of its ancestors, whose leading text passes `accepts`. The recorded tag name wins over nesting. With
 * `startsAtMatch`, only elements whose text starts where the match does are looked at; an exact match can only be
 * the leading text of those, and the walk stops at the first ancestor with text before the match.
 */
function elementWithHead(
  page: PageText,
  start: number,
  end: number,
  tag: string | null,
  accepts: (head: string) => boolean,
  startsAtMatch: boolean,
): Element | null {
  const accepted: Element[] = [];
  for (
    let element: Element | null = page.holderOf(start, end);
    element;
    element = element === page.doc.body ? null : element.parentElement
  ) {
    if (startsAtMatch && page.spanOf(element)?.start !== start) break;
    if (accepts(page.headOf(element))) accepted.push(element);
  }
  return accepted.find((element) => element.localName === tag) ?? accepted[0] ?? null;
}
