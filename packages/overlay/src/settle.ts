// Waits for the page to stop changing before anchors are restored. A page that renders on the client (a SPA, or a
// page that fills itself after load) has not drawn its text yet when overlay.js runs, and restoring then would report
// its comments as "対象が見つからない" (ADR-010).

const quietMs = 300;
const longestMs = 3000;

/**
 * Resolves once the document has loaded and its body has not changed for a moment, or a few seconds after it was
 * called at most (a page whose images or ads keep `load` waiting still gets its pins).
 */
export function whenSettled(doc: Document = document): Promise<void> {
  const view = doc.defaultView ?? window;
  const started = Date.now();
  const loaded =
    doc.readyState === "complete"
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          view.addEventListener("load", () => resolve(), { once: true });
          view.setTimeout(resolve, longestMs);
        });
  return loaded.then(
    () =>
      new Promise<void>((resolve) => {
        let quiet = view.setTimeout(done, quietMs);
        const longest = view.setTimeout(done, Math.max(0, longestMs - (Date.now() - started)));
        const observer = new MutationObserver((records) => {
          // wild-thread's own root does not count: the dock renders while this waits.
          if (records.every((r) => r.target.nodeName === "WILD-THREAD-ROOT" || isOurs(r))) return;
          view.clearTimeout(quiet);
          quiet = view.setTimeout(done, quietMs);
        });
        observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
        function done() {
          observer.disconnect();
          view.clearTimeout(quiet);
          view.clearTimeout(longest);
          resolve();
        }
      }),
  );
}

function isOurs(record: MutationRecord): boolean {
  const nodes = [...record.addedNodes, ...record.removedNodes];
  return nodes.length > 0 && nodes.every((node) => node.nodeName === "WILD-THREAD-ROOT");
}
