import { en } from "./en";
import { type Dictionary, ja } from "./ja";

export type Locale = "ja" | "en";
export type { Dictionary };

export const dictionaries: Record<Locale, Dictionary> = { ja, en };

/**
 * The first of the browser's languages (navigator.languages, in order of preference) that is Japanese or English;
 * English when none is (design-spec 1.2). Region and script subtags do not matter: "ja-JP" and "en-GB" count.
 */
export function pickLocale(languages: readonly string[]): Locale {
  for (const tag of languages) {
    const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
    if (primary === "ja" || primary === "en") return primary;
  }
  return "en";
}

/** Never translated (design-spec 6.10); screens mark it translate="no". */
export const productName = "wild-thread";
