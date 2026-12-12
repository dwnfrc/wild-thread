// Recording where a comment points (ADR-010).
import type { Anchor } from "@wild-thread/contract";
import { collectPageText } from "./page-text";
import { selectorOf } from "./selector";
import { headUnits, tailUnits } from "./units";

/** The Anchor's limits on a quote and its context (02-01, section 5). */
const maxQuote = 5000;
const contextLength = 32;

/**
 * The anchor of a chosen element: its selector and its leading text (up to 120 code units). An element inside a
 * shadow tree of the page is recorded as the element hosting that tree, which the page's selectors can reach.
 */
export function describeElement(element: Element): Anchor {
  const doc = element.ownerDocument;
  let chosen = element;
  for (let root = chosen.getRootNode(); root !== doc && (root as ShadowRoot).host; root = chosen.getRootNode()) {
    chosen = (root as ShadowRoot).host;
  }
  const page = collectPageText(doc);
  return {
    version: 1,
    kind: "element",
    selector: selectorOf(chosen),
    text: page.headOf(chosen),
    prefix: null,
    suffix: null,
  };
}

/**
 * The anchor of a text selection: the selected page text with spaces trimmed, the 32 code units before and after it,
 * and the selector of the innermost element holding the trimmed text. A selection longer than 5000 code units keeps
 * its first 5000. Null when the selection holds no page text: only spaces, only wild-thread's own display, or text
 * inside a shadow tree, which is not page text.
 */
export function describeRange(range: Range): Anchor | null {
  const doc = range.startContainer.ownerDocument ?? (range.startContainer as Document);
  if (range.startContainer.getRootNode() !== doc || range.endContainer.getRootNode() !== doc) return null;
  const page = collectPageText(doc);
  const selected = page.spanOfRange(range);
  const trimmed = page.trim(selected.start, selected.end);
  const { start, end } = page.trim(
    trimmed.start,
    trimmed.start + headUnits(page.text.slice(trimmed.start, trimmed.end), maxQuote).length,
  );
  if (start >= end) return null;

  return {
    version: 1,
    kind: "text",
    selector: selectorOf(page.holderOf(start, end)),
    text: page.text.slice(start, end),
    // One unit more than kept, so that a surrogate pair cut at the edge is seen and dropped whole.
    prefix: tailUnits(page.text.slice(Math.max(0, start - contextLength - 1), start), contextLength),
    suffix: headUnits(page.text.slice(end, end + contextLength + 1), contextLength),
  };
}
