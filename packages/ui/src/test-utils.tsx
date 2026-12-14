import { type JSX, render } from "@solidjs/web";
import { dictionaries, type Locale } from "@wild-thread/i18n";
import { flush } from "solid-js";
import { PortalProvider, WordsProvider } from "./context";

/** Renders `ui` with the words of `locale` and a portal target in the same container. */
export function mount(ui: () => JSX.Element, locale: Locale = "ja") {
  const container = document.createElement("div");
  const portal = document.createElement("div");
  document.body.append(container, portal);
  const dispose = render(
    () => (
      <WordsProvider locale={locale} dictionaries={dictionaries}>
        <PortalProvider mount={portal}>{ui()}</PortalProvider>
      </WordsProvider>
    ),
    container,
  );
  flush();
  return {
    container,
    portal,
    dispose() {
      dispose();
      container.remove();
      portal.remove();
    },
  };
}

/** Lets Kobalte's effects and the parts' requestAnimationFrame callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    flush();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  }
  flush();
}

export function key(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true, ...init });
  target.dispatchEvent(event);
  return event;
}
