// Shared by the gallery pages: the language (?lang=ja|en, else the browser's), the parts' CSS, and the fonts.

import { type JSX, render } from "@solidjs/web";
import { dictionaries, type Locale, pickLocale } from "@wild-thread/i18n";
import { adoptUiStyles, loadFonts, WordsProvider } from "@wild-thread/ui";
import galleryCss from "./gallery.css?inline";

declare const __WT_SERVER__: string;

export const query = new URLSearchParams(location.search);

export function locale(): Locale {
  const asked = query.get("lang");
  return asked === "ja" || asked === "en" ? asked : pickLocale(navigator.languages);
}

export const fontBase = `${__WT_SERVER__}/assets/fonts/`;

/** Renders a document page (not the dock, which lives in a shadow root on the host site). */
export function mountPage(app: () => JSX.Element): void {
  const lang = locale();
  document.documentElement.lang = lang;
  adoptUiStyles();
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(galleryCss);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  void loadFonts(fontBase);
  const root = document.getElementById("root");
  if (!root) throw new Error("#root missing");
  render(
    () => (
      <WordsProvider locale={lang} dictionaries={dictionaries}>
        {app()}
      </WordsProvider>
    ),
    root,
  );
}
