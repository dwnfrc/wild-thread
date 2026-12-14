// The root of wild-thread on a page (ADR-018): one <wild-thread-root> at the end of <body> with an open shadow root.
// Everything wild-thread shows on the page renders inside it; styles come in through adoptedStyleSheets.
import { pageStyleSheet } from "./styles";

export type ShadowMount = {
  host: HTMLElement;
  root: ShadowRoot;
  /** Where the app renders. */
  app: HTMLElement;
  /** Where menus, windows and dialogs render (PortalProvider). */
  portal: HTMLElement;
  dispose: () => void;
};

/**
 * Keys pressed inside wild-thread stay in the shadow root, so a page's shortcuts ("/" to search, "j" and "k" to move,
 * Space to scroll) do not fire while someone writes a comment or moves through a menu. Escape is let through: Kobalte
 * closes menus and windows from a window-level listener, and Esc must close them from a field too (design-spec 6.10).
 * A page listening in the capture phase on window or document still sees the keys first; nothing here can stop that.
 */
function stopKeys(root: ShadowRoot): () => void {
  const stop = (e: Event) => {
    if ((e as KeyboardEvent).key !== "Escape") e.stopPropagation();
  };
  const types = ["keydown", "keyup", "keypress"] as const;
  for (const type of types) root.addEventListener(type, stop);
  return () => {
    for (const type of types) root.removeEventListener(type, stop);
  };
}

export function mountShadowRoot(options: { lang: string; doc?: Document }): ShadowMount {
  const doc = options.doc ?? document;
  const host = doc.createElement("wild-thread-root");
  const root = host.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [pageStyleSheet()];
  const app = doc.createElement("div");
  const portal = doc.createElement("div");
  for (const el of [app, portal]) {
    el.lang = options.lang;
    root.append(el);
  }
  doc.body.append(host);
  const unstop = stopKeys(root);
  return {
    host,
    root,
    app,
    portal,
    dispose: () => {
      unstop();
      host.remove();
    },
  };
}
