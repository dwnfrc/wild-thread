// Approximate matching (ADR-010, step 3) and the rule on numbers that applies to every match.
import DiffMatchPatch from "diff-match-patch";

/** The largest share of the recorded text that may differ, as edits per recorded character (ADR-010). */
const matchThreshold = 0.4;

/** diff-match-patch's match works on patterns of up to 32 characters (its Match_MaxBits). */
const maxPattern = 32;

const dmp = new DiffMatchPatch();
dmp.Match_Threshold = matchThreshold;
// The cheap bounds below turn away texts far apart before a diff runs, so a diff that runs this long compares texts
// with the same characters in another order. Cut short, its edit count only overstates, which can turn a borderline
// match into not found but never the reverse. diff-match-patch's default is 1 s per diff.
dmp.Diff_Timeout = 0.25;

/**
 * A digit as ADR-010 counts them: a decimal digit after NFKC, so full-width "２" and "①" count. Kanji numerals do
 * not: the same characters write ordinary words (一緒、一覧、十分、千葉), whose rewording would read as a changed number.
 */
const isDigit = (char: string | undefined) => char !== undefined && /\p{Nd}/u.test(char.normalize("NFKC"));

/** The runs of digits in `text`. A separator splits a run, so "9,800" and "9800" are different numbers. */
function numbersOf(text: string): string {
  return (text.normalize("NFKC").match(/\p{Nd}+/gu) ?? []).join(" ");
}

/** Edits needed to turn `recorded` into `found`, per character of `recorded`. */
function errorRatio(recorded: string, found: string): number {
  if (recorded.length === 0) return found.length === 0 ? 0 : 1;
  return dmp.diff_levenshtein(dmp.diff_main(recorded, found)) / recorded.length;
}

function leadingDigits(text: string): string {
  let n = 0;
  while (n < text.length && isDigit(text[n])) n++;
  return text.slice(0, n);
}

function trailingDigits(text: string): string {
  let n = text.length;
  while (n > 0 && isDigit(text[n - 1])) n--;
  return text.slice(n);
}

/** The length of the context an anchor records on each side of a quote (02-01, section 5). */
const contextLength = 32;

/**
 * Checks whether `text[start, end)` says the same numbers as a recorded quote. Where the quote starts or ends with a
 * digit, both sides take in the digits next to it: the quote those of its recorded context, the page those of the
 * page text. The page side looks one digit further than the recorded side found, so a digit added next to the quote
 * shows even where the context is empty (the start or end of the page, an imported anchor); when the recorded digits
 * fill the whole context, both stop there. So "¥980" inside "¥9800" counts as a changed number, while a quote "3"
 * taken from "310" matches the unchanged page. Numbers are what a page fixes (prices, counts, dates); a place whose
 * numbers changed is reported as not found, so that the reviewer checks the fix (ADR-010).
 */
export function numbersMatcher(recorded: {
  text: string;
  prefix: string | null;
  suffix: string | null;
}): (text: string, start: number, end: number) => boolean {
  const quote = recorded.text;
  const before = isDigit(quote[0]) ? trailingDigits(recorded.prefix ?? "") : "";
  const after = isDigit(quote[quote.length - 1]) ? leadingDigits(recorded.suffix ?? "") : "";
  const numbers = numbersOf(before + quote + after);
  const reach = (digits: string) => (digits.length >= contextLength ? contextLength : digits.length + 1);
  const leftReach = reach(before);
  const rightReach = reach(after);
  return (text, start, end) => {
    let s = start;
    let e = end;
    const leftmost = Math.max(0, start - leftReach);
    const rightmost = Math.min(text.length, end + rightReach);
    while (s > leftmost && isDigit(text[s]) && isDigit(text[s - 1])) s--;
    while (e < rightmost && e > s && isDigit(text[e - 1]) && isDigit(text[e])) e++;
    return numbersOf(text.slice(s, e)) === numbers;
  };
}

/** Whether a text found on the page passes for the recorded one: within the threshold and with the same numbers. */
export function isSimilar(recorded: string, found: string): boolean {
  return errorRatio(recorded, found) <= matchThreshold && numbersOf(recorded) === numbersOf(found);
}

/** How many characters of `a` also occur in `b`, counted with repeats (code units, as diff-match-patch counts). */
function sharedCharacters(a: string, b: string): number {
  const counts = new Map<string, number>();
  for (let i = 0; i < b.length; i++) counts.set(b[i] as string, (counts.get(b[i] as string) ?? 0) + 1);
  let shared = 0;
  for (let i = 0; i < a.length; i++) {
    const left = counts.get(a[i] as string) ?? 0;
    if (left > 0) {
      counts.set(a[i] as string, left - 1);
      shared++;
    }
  }
  return shared;
}

/**
 * Whether `text` may hold `pattern` with at most `maxErrors` edits. Such a match keeps at least
 * `pattern.length - maxErrors` of the pattern's characters within `pattern.length + maxErrors` characters, so a
 * window of that length with fewer of them rules the match out. One pass over the page, instead of the bitap scan's
 * pass per error level, for the quotes that are gone.
 */
function mayHold(text: string, pattern: string, maxErrors: number): boolean {
  const need = pattern.length - maxErrors;
  const width = pattern.length + maxErrors;
  const wanted = new Map<string, number>();
  for (let i = 0; i < pattern.length; i++)
    wanted.set(pattern[i] as string, (wanted.get(pattern[i] as string) ?? 0) + 1);
  const held = new Map<string, number>();
  let shared = 0;
  for (let i = 0; i < text.length; i++) {
    const entering = text[i] as string;
    const want = wanted.get(entering);
    if (want !== undefined) {
      const have = (held.get(entering) ?? 0) + 1;
      held.set(entering, have);
      if (have <= want) shared++;
    }
    if (i >= width) {
      const leaving = text[i - width] as string;
      const wantLeaving = wanted.get(leaving);
      if (wantLeaving !== undefined) {
        const have = held.get(leaving) as number;
        if (have <= wantLeaving) shared--;
        held.set(leaving, have - 1);
      }
    }
    if (shared >= need) return true;
  }
  return false;
}

/**
 * Finds the place in `text` that looks most like `recorded`, preferring places near `expected`. The first
 * 32 characters locate it; the whole of `recorded` is then compared from there.
 */
export function findApproximate(
  text: string,
  recorded: string,
  expected: number,
): { start: number; end: number } | null {
  if (recorded.length === 0) return null;
  const pattern = recorded.slice(0, maxPattern);
  if (!mayHold(text, pattern, Math.floor(pattern.length * matchThreshold))) return null;
  // Distance from `expected` only breaks ties: the page may have moved the text anywhere.
  dmp.Match_Distance = Math.max(text.length, 1) * 1000;
  const loc = dmp.match_main(text, pattern, expected);
  if (loc < 0) return null;

  const window = text.slice(loc, loc + recorded.length + Math.ceil(recorded.length * matchThreshold));
  // Every recorded character missing from the window costs at least one edit.
  if (recorded.length - sharedCharacters(recorded, window) > recorded.length * matchThreshold) return null;
  const diffs = dmp.diff_main(recorded, window);
  let start = loc;
  let end = loc + window.length;
  // Text the page has before or after the match is not part of it.
  const first = diffs[0];
  if (first && first[0] === DiffMatchPatch.DIFF_INSERT) {
    start += first[1].length;
    diffs.shift();
  }
  const last = diffs[diffs.length - 1];
  if (last && last[0] === DiffMatchPatch.DIFF_INSERT) {
    end -= last[1].length;
    diffs.pop();
  }
  if (dmp.diff_levenshtein(diffs) / recorded.length > matchThreshold) return null;
  return { start, end };
}
