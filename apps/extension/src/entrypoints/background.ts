// The extension's background (ADR-007): it keeps the server, site.check's answer and the token, and makes the
// requests for the content scripts (createBackground).
import { browser } from "wxt/browser";
import { createBackground, type From } from "../background-core";
import type { Message } from "../messages";

export default defineBackground(() => {
  // The token is read here only: content scripts (in pages) and the popup ask the background instead.
  browser.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch((error: unknown) => {
    console.error("[wild-thread] content scripts can read the extension's storage", error);
  });
  const background = createBackground({
    storage: {
      get: async (key) => (await browser.storage.local.get(key))[key],
      set: (key, value) => browser.storage.local.set({ [key]: value }),
      remove: (key) => browser.storage.local.remove(key),
    },
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    launchWebAuthFlow: (url) => browser.identity.launchWebAuthFlow({ url, interactive: true }),
    redirectUrl: () => browser.identity.getRedirectURL(),
    activeTabId: async (windowId) => (await browser.tabs.query({ active: true, windowId }))[0]?.id,
    capture: (windowId) => browser.tabs.captureVisibleTab(windowId, { format: "png" }),
  });
  const extensionPage = browser.runtime.getURL("/");

  /** Content scripts in a tab's top frame, or the extension's own pages (there is no externally_connectable). */
  function fromOf(sender: Parameters<Parameters<typeof browser.runtime.onMessage.addListener>[0]>[1]): From | null {
    if (sender.id !== browser.runtime.id) return null;
    // The popup's page, also when opened in a tab; content scripts never run in the extension's own pages.
    if (sender.url?.startsWith(extensionPage)) return { extension: true };
    const tab = sender.tab;
    if (tab?.id !== undefined && sender.frameId === 0 && sender.origin)
      return { page: { origin: sender.origin, tabId: tab.id, windowId: tab.windowId } };
    return null;
  }

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const from = fromOf(sender);
    if (!from) return false;
    background.handle(message as Message, from).then(
      (value) => sendResponse({ ok: true, value }),
      (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  });
});
