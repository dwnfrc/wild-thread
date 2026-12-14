import { afterEach, expect, test, vi } from "vitest";
import { mountShadowRoot, type ShadowMount } from "./shadow";

let mounted: ShadowMount | undefined;
afterEach(() => {
  mounted?.dispose();
  mounted = undefined;
});

test("one <wild-thread-root> at the end of body, with an open shadow root holding the styles (ADR-018)", () => {
  document.body.append(document.createElement("main"));
  mounted = mountShadowRoot({ lang: "ja" });
  expect(document.body.lastElementChild).toBe(mounted.host);
  expect(mounted.host.tagName).toBe("WILD-THREAD-ROOT");
  expect(mounted.host.shadowRoot).toBe(mounted.root);
  expect(mounted.root.adoptedStyleSheets).toHaveLength(1);
  expect(mounted.app.lang).toBe("ja");
  expect(mounted.portal.lang).toBe("ja");
  mounted.dispose();
  expect(document.querySelector("wild-thread-root")).toBeNull();
  mounted = undefined;
});

test("keys pressed inside wild-thread do not reach the page's shortcuts; Esc does", () => {
  mounted = mountShadowRoot({ lang: "ja" });
  const textarea = document.createElement("textarea");
  const button = document.createElement("button");
  mounted.app.append(textarea, button);
  const page = vi.fn();
  document.addEventListener("keydown", page);
  try {
    for (const key of ["j", "/", "Enter"])
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true }));
    expect(page).not.toHaveBeenCalled();
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    expect(page).toHaveBeenCalledTimes(1);
    // On a button or a menu as well: arrows and Space move through wild-thread, not the page.
    for (const key of [" ", "ArrowDown", "j"]) {
      button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true }));
    }
    expect(page).toHaveBeenCalledTimes(1);
  } finally {
    document.removeEventListener("keydown", page);
  }
});
