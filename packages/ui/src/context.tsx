import { type Dictionary, dictionaries, type Locale } from "@wild-thread/i18n";
import { createContext, type ParentProps, useContext } from "solid-js";

export type Words = { readonly locale: Locale; readonly t: Dictionary };

const WordsContext = createContext<Words>();

/** Gives the parts the words of one language (design-spec 1.2 decides which; see pickLocale). */
export function WordsProvider(props: ParentProps<{ locale: Locale }>) {
  const words: Words = {
    get locale() {
      return props.locale;
    },
    get t() {
      return dictionaries[props.locale];
    },
  };
  return <WordsContext value={words}>{props.children}</WordsContext>;
}

export const useWords = (): Words => useContext(WordsContext);

const PortalContext = createContext<HTMLElement | null>(null);

/**
 * Where menus, windows and dialogs render. On a page that is an element inside wild-thread's shadow root, so they stay
 * out of the page's CSS (ADR-018); without a provider Kobalte's default, document.body, applies.
 */
export function PortalProvider(props: ParentProps<{ mount: HTMLElement }>) {
  return <PortalContext value={props.mount}>{props.children}</PortalContext>;
}

export const usePortalMount = (): HTMLElement | undefined => useContext(PortalContext) ?? undefined;
