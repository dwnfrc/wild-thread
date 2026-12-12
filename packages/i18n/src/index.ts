import { en } from "./en";
import { type Dictionary, ja } from "./ja";

export type Locale = "ja" | "en";
export type { Dictionary };

export const dictionaries: Record<Locale, Dictionary> = { ja, en };
