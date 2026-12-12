// Lengths in the Anchor count UTF-16 code units (02-01, section 5). Cutting there must not leave half of a surrogate
// pair behind, which would turn into U+FFFD on the way to the server and no longer match the page.

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** The first `max` code units of `text`, one fewer when the cut would split a surrogate pair. */
export function headUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  return isHighSurrogate(text.charCodeAt(max - 1)) ? text.slice(0, max - 1) : text.slice(0, max);
}

/** The last `max` code units of `text`, one fewer when the cut would split a surrogate pair. */
export function tailUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  const start = text.length - max;
  return isLowSurrogate(text.charCodeAt(start)) ? text.slice(start + 1) : text.slice(start);
}
