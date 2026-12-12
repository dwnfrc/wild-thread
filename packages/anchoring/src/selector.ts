// CSS selectors for anchors (ADR-010): stop at a stable id or a unique data-testid, otherwise chain tag names and
// :nth-of-type() up to <body>. Class names are left out, as builds often rename them.

/** The Anchor's limit on the selector (02-01, section 5). */
const maxSelector = 2000;

/**
 * Ids that a framework or a counter seems to have made, which change from build to build: runs of digits
 * (`ember1234`, `input-17`), React's useId (`:r1:`, `«r1»`), and ids starting with a digit.
 */
const generatedId = /\d{2,}|[:«»]|^\d/;

/**
 * CSS.escape leaves U+0080 to U+009F as they are, and the Anchor's selector may not hold control characters
 * (02-01, section 5); such ids and test ids are not used.
 */
const controlCharacter = /\p{Cc}/u;

function idSegment(element: Element, doc: Document): string | null {
  const id = element.getAttribute("id");
  if (!id || generatedId.test(id) || controlCharacter.test(id) || doc.getElementById(id) !== element) return null;
  return `#${CSS.escape(id)}`;
}

function testIdSegment(element: Element, doc: Document): string | null {
  const testId = element.getAttribute("data-testid");
  if (!testId || controlCharacter.test(testId)) return null;
  const segment = `[data-testid="${CSS.escape(testId)}"]`;
  return doc.querySelectorAll(segment).length === 1 ? segment : null;
}

function typeSegment(element: Element): string {
  const tag = CSS.escape(element.localName);
  let n = 1;
  for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
    if (sibling.localName === element.localName) n++;
  }
  return `${tag}:nth-of-type(${n})`;
}

/**
 * The selector that finds `element` again. When the chain would pass the Anchor's 2000 characters, the segments
 * nearest <body> are dropped; the rest still finds the element on most pages.
 */
export function selectorOf(element: Element): string {
  const doc = element.ownerDocument;
  const segments: string[] = [];
  for (let current: Element | null = element; current; current = current.parentElement) {
    const stop = idSegment(current, doc) ?? testIdSegment(current, doc);
    if (stop) {
      segments.unshift(stop);
      break;
    }
    if (current === doc.body || !current.parentElement) {
      segments.unshift(CSS.escape(current.localName));
      break;
    }
    segments.unshift(typeSegment(current));
  }
  while (segments.length > 1 && segments.join(" > ").length > maxSelector) segments.shift();
  return segments.join(" > ");
}

/** The element a recorded selector finds now. Null when none does or the selector does not parse. */
export function queryAnchorElement(doc: Document, selector: string): Element | null {
  try {
    return doc.querySelector(selector);
  } catch (error) {
    if (error instanceof DOMException) return null;
    throw error;
  }
}

/** The tag name the selector ends in, or null when it ends in an id or a data-testid. */
export function tagOfSelector(selector: string): string | null {
  const last = selector.split(" > ").pop() ?? "";
  const match = /^([a-zA-Z][\w-]*)(?::nth-of-type\(\d+\))?$/.exec(last);
  return match?.[1] ?? null;
}
