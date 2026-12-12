// The page text that quotes, their context and the leading text of elements are taken from (ADR-010): the text nodes
// under <body> in document order, each run of HTML whitespace collapsed into one space. It depends on the markup
// only, not on layout, so it reads the same in the browser and in happy-dom, and across screen sizes.
//
// A PageText is a snapshot of the page when it was collected. It is used within the call that collected it and
// not kept: once the page changes, its nodes and offsets no longer match. The package exports no way to hold one.

import { headUnits } from "./units";

/** Subtrees whose text is not page text. `wild-thread-root` holds wild-thread's own display (ADR-018). */
const skippedElements = new Set(["script", "style", "noscript", "template", "wild-thread-root"]);

const isCollapsible = (code: number) =>
  code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d;

export type Span = { start: number; end: number };

export class PageText {
  readonly doc: Document;
  readonly text: string;
  private readonly nodes: Text[];
  private readonly nodeIndex: Map<Node, number>;
  /** Index in `text` of the first character node k contributes; `nodeStart[k + 1]` ends it. */
  private readonly nodeStart: number[];
  /** For each character of `text`, the node and offset it came from (a collapsed run maps to its first character). */
  private readonly charNode: number[];
  private readonly charOffset: number[];
  /** Where each element's text lies in `text`, spaces not yet trimmed; recorded on the same walk. */
  private readonly elementSpans: Map<Element, Span>;

  constructor(doc: Document) {
    this.doc = doc;
    this.nodes = [];
    this.nodeIndex = new Map();
    this.nodeStart = [];
    this.charNode = [];
    this.charOffset = [];
    this.elementSpans = new Map();
    const out: string[] = [];
    if (doc.body) {
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: (node) =>
          node.nodeType === Node.ELEMENT_NODE && skippedElements.has((node as Element).localName)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      });
      // Elements whose subtree the walk is in, outermost first. A node's parent is <body> or the last of them.
      const open: Element[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        while (open.length > 0 && open[open.length - 1] !== node.parentNode) {
          (this.elementSpans.get(open.pop() as Element) as Span).end = out.length;
        }
        if (node.nodeType === Node.ELEMENT_NODE) {
          this.elementSpans.set(node as Element, { start: out.length, end: out.length });
          open.push(node as Element);
          continue;
        }
        const k = this.nodes.length;
        this.nodes.push(node as Text);
        this.nodeIndex.set(node, k);
        this.nodeStart.push(out.length);
        const data = (node as Text).data;
        for (let i = 0; i < data.length; i++) {
          const code = data.charCodeAt(i);
          if (isCollapsible(code)) {
            if (out.length === 0 || out[out.length - 1] === " ") continue;
            out.push(" ");
          } else {
            out.push(data[i] as string);
          }
          this.charNode.push(k);
          this.charOffset.push(i);
        }
      }
      for (const element of open) (this.elementSpans.get(element) as Span).end = out.length;
    }
    this.nodeStart.push(out.length);
    this.text = out.join("");
  }

  /**
   * Where the text of `element` lies in `text`, spaces at both ends left out. Null when it is not under <body> or is
   * inside a subtree whose text is not page text.
   */
  spanOf(element: Element): Span | null {
    if (element === this.doc.body) return this.trim(0, this.text.length);
    const span = this.elementSpans.get(element);
    return span ? this.trim(span.start, span.end) : null;
  }

  /** The leading text of an element as an element anchor records it (ADR-010): up to 120 code units. */
  headOf(element: Element): string {
    const span = this.spanOf(element);
    return span ? headUnits(this.text.slice(span.start, span.end), 120) : "";
  }

  /**
   * Where a DOM range of this document lies in `text`. Content outside the page text (wild-thread's display,
   * scripts) counts as none.
   */
  spanOfRange(range: Range): Span {
    return {
      start: this.indexAt(range.startContainer, range.startOffset),
      end: this.indexAt(range.endContainer, range.endOffset),
    };
  }

  /** A DOM range over `text[start, end)`; `start < end` and both within `text`. */
  rangeOf(start: number, end: number): Range {
    const range = this.doc.createRange();
    range.setStart(this.nodes[this.charNode[start] as number] as Text, this.charOffset[start] as number);
    range.setEnd(this.nodes[this.charNode[end - 1] as number] as Text, (this.charOffset[end - 1] as number) + 1);
    return range;
  }

  /** The innermost element holding all of `text[start, end)`; `start < end` and both within `text`. */
  holderOf(start: number, end: number): Element {
    const first = this.nodes[this.charNode[start] as number] as Text;
    const last = this.nodes[this.charNode[end - 1] as number] as Text;
    const ancestors = new Set<Node>();
    for (let node: Node | null = first.parentNode; node; node = node.parentNode) ancestors.add(node);
    let holder = last.parentNode as Node;
    while (!ancestors.has(holder)) holder = holder.parentNode as Node;
    return holder as Element;
  }

  /** Narrows `[start, end)` so that it neither starts nor ends with a space. */
  trim(start: number, end: number): Span {
    let s = start;
    let e = end;
    while (s < e && this.text[s] === " ") s++;
    while (e > s && this.text[e - 1] === " ") e--;
    return { start: s, end: e };
  }

  private indexAt(container: Node, offset: number): number {
    const k = this.nodeIndex.get(container);
    if (k !== undefined) {
      let i = this.nodeStart[k] as number;
      const end = this.nodeStart[k + 1] as number;
      while (i < end && (this.charOffset[i] as number) < offset) i++;
      return i;
    }
    // A boundary between nodes: count the text of every node that starts before it.
    const point = this.doc.createRange();
    point.setStart(container, offset);
    return this.nodeStart[this.lowerBound((node) => point.comparePoint(node, 0) >= 0)] as number;
  }

  /** The first node index for which `isAtOrAfter` holds; it must be false for a prefix of the nodes and true after. */
  private lowerBound(isAtOrAfter: (node: Text) => boolean): number {
    let lo = 0;
    let hi = this.nodes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (isAtOrAfter(this.nodes[mid] as Text)) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
}

export function collectPageText(doc: Document = document): PageText {
  return new PageText(doc);
}
