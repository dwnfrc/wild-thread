const focusable =
  'textarea:not([disabled]), input:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** Focuses the first field or control inside `root`, or `root` itself when it has none. */
export function focusFirst(root: HTMLElement | undefined): void {
  if (!root) return;
  const target =
    root.querySelector<HTMLElement>("textarea:not([disabled])") ?? root.querySelector<HTMLElement>(focusable);
  if (target) target.focus({ preventScroll: true });
  else {
    if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
    root.focus({ preventScroll: true });
  }
}

/**
 * The focused element, looking inside shadow roots (document.activeElement stops at the shadow host). Null when
 * nothing has focus, including a host whose focused element was just removed from its shadow root.
 */
export function deepActiveElement(doc: Document = document): HTMLElement | null {
  let active = doc.activeElement;
  while (active?.shadowRoot) {
    const inner = active.shadowRoot.activeElement;
    if (!inner) return null;
    active = inner;
  }
  return active instanceof HTMLElement && active !== doc.body ? active : null;
}
