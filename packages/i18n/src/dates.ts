// Dates on the screens: in the display language's form, with the year only when it is not this year (design-spec 6.10).
import type { Locale } from "./index";

const sameYear = (date: Date, now: Date) => date.getFullYear() === now.getFullYear();

/** "12/06 10:20" in Japanese; the year is added outside this year ("2025/12/06 10:20"). */
export function formatDateTime(locale: Locale, date: Date, now: Date = new Date()): string {
  return new Intl.DateTimeFormat(locale, {
    year: sameYear(date, now) ? undefined : "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/** "12/06" in Japanese, as in 「加藤が 12/06 に解決」; the year is added outside this year. */
export function formatDate(locale: Locale, date: Date, now: Date = new Date()): string {
  return new Intl.DateTimeFormat(locale, {
    year: sameYear(date, now) ? undefined : "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
