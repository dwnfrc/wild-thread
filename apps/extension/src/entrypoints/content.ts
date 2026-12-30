// Every page gets this script; it draws only on the saved server's pages (runContent).
import { browser } from "wxt/browser";
import { runContent } from "../content-core";
import { send } from "../send";

export default defineContentScript({
  matches: ["<all_urls>"],
  runAt: "document_idle",
  main(ctx) {
    runContent({
      send,
      fonts: browser.runtime.getURL("/fonts/" as "/"),
      gone: () => ctx.isInvalid,
      onInvalidated: (dispose) => ctx.onInvalidated(dispose),
    }).catch((error: unknown) => console.warn("[wild-thread] could not start", error));
  },
});
