// Choosing where to comment (design-spec 6.1 場所を選ぶ状態, 6.10). While it runs, the page's links and buttons do
// nothing: presses are caught on window in the capture phase, before the page's own listeners. Default actions that
// make a text selection are left alone, so a drag still selects text. wild-thread's own UI is never picked.

export type Picked = { kind: "element"; element: Element } | { kind: "text"; range: Range };

export type PickerOptions = {
  /** wild-thread's root (<wild-thread-root>); events inside it pass untouched. */
  host: Element;
  onHover: (element: Element | null) => void;
  onPick: (picked: Picked) => void;
  onCancel: () => void;
  /** Read out where the keyboard moved the highlight. */
  announce?: (text: string) => void;
  /**
   * Whether wild-thread's own panel hides the element (the comment list, design-spec 6.13). The keyboard passes over
   * such elements as over those off the screen; a press cannot reach them anyway.
   */
  covered?: (element: Element) => boolean;
};

const nothingCovered = () => false;

const skippedTags = new Set([
  "HTML",
  "BODY",
  "HEAD",
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "META",
  "LINK",
  "BR",
  "WBR",
]);

/** An element inside an <svg> is picked as the whole drawing (an icon's path is not something to comment on). */
function outermostSvg(element: Element): Element {
  let current: Element = element;
  while (current instanceof SVGElement && current.ownerSVGElement) current = current.ownerSVGElement;
  return current;
}

function isVisible(element: Element): boolean {
  if (element.getClientRects().length === 0) return false;
  const check = (element as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
  return typeof check === "function" ? check.call(element, { visibilityProperty: true }) : true;
}

/** What a press on `target` picks; null for the page's root, wild-thread itself and the like. */
export function candidateFrom(target: EventTarget | null, host: Element): Element | null {
  if (!(target instanceof Element)) return null;
  const element = outermostSvg(target);
  if (skippedTags.has(element.tagName) || element === host || host.contains(element)) return null;
  return element;
}

function isCandidate(element: Element, host: Element, covered: (element: Element) => boolean): boolean {
  return candidateFrom(element, host) === element && isVisible(element) && !covered(element);
}

/** Every pickable element of the page in document order, for moving with the keyboard. */
function candidates(doc: Document, host: Element, covered: (element: Element) => boolean): Element[] {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      const element = node as Element;
      if (element === host) return NodeFilter.FILTER_REJECT;
      if (element instanceof SVGElement && element.ownerSVGElement) return NodeFilter.FILTER_REJECT;
      return isCandidate(element, host, covered) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const list: Element[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) list.push(node as Element);
  return list;
}

export type Move = "next" | "previous" | "parent" | "child";

/**
 * Where the keyboard goes from `current` (design-spec 6.10): Tab and ↓ to the next element in document order,
 * Shift+Tab and ↑ to the previous one, ← up to the enclosing element, → into the first element inside. With nothing
 * highlighted yet, any move starts at the first element showing in the viewport. At either end, it stays.
 */
export function moveFrom(
  current: Element | null,
  move: Move,
  doc: Document,
  host: Element,
  covered: (element: Element) => boolean = nothingCovered,
): Element | null {
  const list = candidates(doc, host, covered);
  const index = current ? list.indexOf(current) : -1;
  if (!current || index < 0) {
    const height = doc.defaultView?.innerHeight ?? 0;
    const showing = list.find((element) => {
      const rect = element.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < height;
    });
    return showing ?? list[0] ?? null;
  }
  switch (move) {
    case "next":
      return list[index + 1] ?? current;
    case "previous":
      return list[index - 1] ?? current;
    case "child": {
      const inside = list[index + 1];
      return inside && current.contains(inside) ? inside : current;
    }
    case "parent": {
      let parent = current.parentElement;
      while (parent && !isCandidate(parent, host, covered)) parent = parent.parentElement;
      return parent ?? current;
    }
  }
}

const moves: Record<string, Move> = {
  ArrowDown: "next",
  ArrowUp: "previous",
  ArrowLeft: "parent",
  ArrowRight: "child",
};

/** The page's text selection, unless it is empty or touches wild-thread. */
export function pageSelection(doc: Document, host: Element): Range | null {
  const selection = doc.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (host.contains(range.commonAncestorContainer) || range.toString().trim() === "") return null;
  return range.cloneRange();
}

/** What the keyboard's highlight is read out as: the element's text, or for an image or an icon button its name. */
function textStart(element: Element): string {
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
  const named =
    text || element.getAttribute("aria-label") || element.getAttribute("alt") || element.getAttribute("title");
  return (named ?? "").trim().slice(0, 80);
}

/** Controls whose press does something before any click: a select opens its list, a field takes the keyboard. */
const pressable = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest("input, select, textarea, button, [contenteditable]:not([contenteditable='false'])") !== null;

/** Starts choosing a place; returns the function that stops it. */
export function startPicking(options: PickerOptions, win: Window = window): () => void {
  const doc = win.document;
  const { host } = options;
  let current: Element | null = null;
  let pickedText = false;
  const ours = (e: Event) => e.composedPath().includes(host);

  const highlight = (element: Element | null) => {
    current = element;
    options.onHover(element);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    highlight(ours(e) ? null : candidateFrom(e.target, host));
  };
  // The page's own handlers for presses do not run; the browser's text selection still does, except on a page's
  // controls, which would open or take the keyboard (a phone's keyboard would come up).
  const swallow = (e: Event) => {
    if (ours(e)) return;
    e.stopPropagation();
    if ((e.type === "pointerdown" || e.type === "mousedown") && pressable(e.target)) e.preventDefault();
  };
  // The pick is handed over a task later: the click that follows a drag inside one link comes first and is swallowed
  // here, while picking still runs, instead of following the link.
  const takeSelection = () => {
    const range = pageSelection(doc, host);
    if (!range) return;
    pickedText = true;
    win.setTimeout(() => options.onPick({ kind: "text", range }), 0);
  };
  const onMouseUp = (e: MouseEvent) => {
    if (ours(e)) return;
    e.stopPropagation();
    pickedText = false;
    takeSelection();
  };
  // A long press selects text on a touch screen; the selection is read once the finger lifts.
  const onTouchEnd = (e: TouchEvent) => {
    if (ours(e)) return;
    e.stopPropagation();
    win.setTimeout(() => {
      if (!pickedText) takeSelection();
    }, 0);
  };
  const onClick = (e: MouseEvent) => {
    if (ours(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (pickedText) {
      pickedText = false;
      return;
    }
    if (pageSelection(doc, host)) return;
    const element = candidateFrom(e.target, host);
    if (element) options.onPick({ kind: "element", element });
  };
  const onBlocked = (e: Event) => {
    if (ours(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      options.onCancel();
      return;
    }
    const move = e.key === "Tab" ? (e.shiftKey ? "previous" : "next") : moves[e.key];
    if (move && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      const next = moveFrom(current, move, doc, host, options.covered);
      if (next && next !== current) {
        // Instant: a page's smooth scrolling would animate even for someone who asked for less motion.
        next.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        highlight(next);
        const text = textStart(next);
        if (text) options.announce?.(text);
      }
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      if (current) {
        e.preventDefault();
        e.stopPropagation();
        options.onPick({ kind: "element", element: current });
      } else if (!ours(e)) {
        // Nothing highlighted: the key must not press the page's focused button. On the × it stops picking.
        e.preventDefault();
        e.stopPropagation();
      }
    }
  };

  const listeners: [string, EventListener][] = [
    ["pointermove", onPointerMove as EventListener],
    ["pointerdown", swallow],
    ["mousedown", swallow],
    ["touchstart", swallow],
    ["pointerup", swallow],
    ["mouseup", onMouseUp as EventListener],
    ["touchend", onTouchEnd as EventListener],
    ["click", onClick as EventListener],
    ["auxclick", onBlocked],
    ["dblclick", onBlocked],
    ["dragstart", onBlocked],
    ["submit", onBlocked],
    ["keydown", onKeyDown as EventListener],
  ];
  // An error in wild-thread's own handling stays out of the page's error reporting (02-01, section 11).
  const guarded = listeners.map(([type, listener]): [string, EventListener] => [
    type,
    (e) => {
      try {
        listener(e);
      } catch (error) {
        console.warn("[wild-thread] choosing a place failed", error);
      }
    },
  ]);
  for (const [type, listener] of guarded) win.addEventListener(type, listener, { capture: true });

  // While choosing, the page shows the crosshair (overlay.html), over links and buttons too: pressing them now picks
  // a place instead of following them.
  const cursor = new CSSStyleSheet();
  cursor.replaceSync("*, *::before, *::after { cursor: crosshair !important; }");
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, cursor];

  return () => {
    for (const [type, listener] of guarded) win.removeEventListener(type, listener, { capture: true });
    doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((sheet) => sheet !== cursor);
    options.onHover(null);
  };
}
