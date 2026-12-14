import { render } from "@solidjs/web";
import { dictionaries, pickLocale } from "@wild-thread/i18n";
import { adoptUiStyles, loadFonts, WordsProvider } from "@wild-thread/ui";
import { App } from "./App";
import { createApi } from "./api";

const locale = pickLocale(navigator.languages ?? [navigator.language]);
// The document's language follows the display language, so screen readers use the right voice (design-spec 6.10).
document.documentElement.lang = locale;
adoptUiStyles();
void loadFonts("/assets/fonts/");

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
const api = createApi();
render(
  () => (
    <WordsProvider locale={locale} dictionaries={dictionaries}>
      <App api={api} />
    </WordsProvider>
  ),
  root,
);
