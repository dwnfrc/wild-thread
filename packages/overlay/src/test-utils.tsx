import { type JSX, render } from "@solidjs/web";
import type { Thread } from "@wild-thread/contract";
import { pageDictionaries } from "@wild-thread/i18n";
import { PortalProvider, WordsProvider } from "@wild-thread/ui";
import { flush } from "solid-js";

/** Renders `ui` at the end of the page, or in `root`: a shadow root, as mountShadowRoot (packages/ui) does it. */
export function mount(ui: () => JSX.Element, root: ParentNode = document.body) {
  const container = document.createElement("div");
  const portal = document.createElement("div");
  root.append(container, portal);
  const dispose = render(
    () => (
      <WordsProvider locale="ja" dictionaries={pageDictionaries}>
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

/** Lets effects, frames and promise callbacks run. */
export async function settle(ms = 0): Promise<void> {
  for (let i = 0; i < 3; i++) {
    flush();
    await new Promise((resolve) => setTimeout(resolve, ms));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  }
  flush();
}

const year = new Date().getFullYear();

export function thread(over: Partial<Thread> = {}): Thread {
  return {
    id: "01a23ffe-e880-742e-b4a1-055b30c2237b",
    pagePath: "/pricing",
    anchor: { version: 1, kind: "element", selector: "#cta", text: "申し込みはこちら", prefix: null, suffix: null },
    pageVersion: null,
    status: "open",
    anchorStatus: "found",
    hasScreenshot: false,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: `${year}-12-06T01:20:00.000Z`,
    updatedAt: `${year}-12-06T02:02:00.000Z`,
    comments: [
      {
        id: "01a23ffe-e880-742e-b4a1-055b30c2237c",
        authorName: "加藤",
        authorId: "u1",
        body: "ボタンの文言を\nもう少し具体的に",
        createdAt: `${year}-12-06T01:20:00.000Z`,
      },
    ],
    ...over,
  };
}
