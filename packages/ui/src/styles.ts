// All of wild-thread's CSS as one string: the tokens, then each part's file (ADR-006). The admin and the popup adopt
// it into their document, pages into the shadow root.
import { tokenCss } from "virtual:wild-thread/tokens";
import base from "./base.css?inline";
import button from "./button.css?inline";
import chip from "./chip.css?inline";
import dialog from "./dialog.css?inline";
import dock from "./dock.css?inline";
import field from "./field.css?inline";
import icons from "./icons.css?inline";
import layouts from "./layouts.css?inline";
import mark from "./mark.css?inline";
import menu from "./menu.css?inline";
import misc from "./misc.css?inline";
import select from "./select.css?inline";
import windowCss from "./window.css?inline";

// base.css first: its `:host { all: initial }` would otherwise undo the tokens' color-scheme on the shadow host.
export const uiCss = [
  base,
  tokenCss,
  icons,
  mark,
  misc,
  button,
  field,
  chip,
  select,
  menu,
  windowCss,
  dialog,
  layouts,
  dock,
].join("\n");

export function uiStyleSheet(): CSSStyleSheet {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(uiCss);
  return sheet;
}

/** Adds the CSS to a document (the admin, the popup); pages use mountShadowRoot instead. */
export function adoptUiStyles(doc: Document = document): void {
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, uiStyleSheet()];
}
