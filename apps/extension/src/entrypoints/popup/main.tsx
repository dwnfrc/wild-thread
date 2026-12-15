import { render } from "@solidjs/web";
import { dictionaries, pickLocale } from "@wild-thread/i18n";
import { adoptUiStyles, loadFonts, WordsProvider } from "@wild-thread/ui";
import { browser } from "wxt/browser";
import { Popup } from "../../popup";
import { send } from "../../send";

const locale = pickLocale(navigator.languages ?? [navigator.language]);
// The document's language follows the display language, so screen readers use the right voice (design-spec 6.10).
document.documentElement.lang = locale;
adoptUiStyles();

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
// Drawn once the saved server and the fonts are in, so that the popup does not change its text and size as it opens.
const [saved] = await Promise.all([
  send({ kind: "server" }).catch((error: unknown) => {
    console.warn("[wild-thread] the background did not answer", error);
    return null;
  }),
  loadFonts(browser.runtime.getURL("/fonts/" as "/")),
]);
render(
  () => (
    <WordsProvider locale={locale} dictionaries={dictionaries}>
      <Popup send={send} saved={saved} />
    </WordsProvider>
  ),
  root,
);
