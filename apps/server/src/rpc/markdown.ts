// The Markdown export (02-01, section 5): one section per thread, for AI agents and issues.
import type { Locale, Thread } from "@wild-thread/contract";
import { dictionaries } from "@wild-thread/i18n";

const headingLength = 40;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Cut by code points, so that a pair of surrogates (an emoji) is not split. */
function shorten(text: string): string {
  const chars = Array.from(oneLine(text));
  return chars.length > headingLength ? `${chars.slice(0, headingLength).join("").trimEnd()}…` : chars.join("");
}

/** A code span that survives backticks inside the selector (CommonMark: a longer fence, padded with spaces). */
export function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Later lines of a body are indented so that they stay inside the list item. */
const listItemText = (body: string) => body.replace(/\r\n?/g, "\n").split("\n").join("\n  ");

/** A thread's heading, ID, status and place, one line each. `status` replaces the plain word for it. */
export function threadHead(thread: Thread, locale: Locale, status?: (word: string) => string): string[] {
  const words = dictionaries[locale].transfer.markdown;
  const { anchor } = thread;
  const title = shorten(anchor.text);
  const location =
    anchor.kind === "element" ? words.element(codeSpan(oneLine(anchor.selector))) : words.text(oneLine(anchor.text));
  const state = thread.status === "open" ? words.open : words.resolved;
  return [
    title ? `## ${thread.pagePath} — ${title}` : `## ${thread.pagePath}`,
    `- ${words.id}: ${thread.id}`,
    `- ${words.status}: ${status ? status(state) : state}`,
    `- ${words.location}: ${location}`,
  ];
}

export function renderMarkdown(threads: Thread[], locale: Locale, timeZone: string): string {
  const words = dictionaries[locale].transfer.markdown;
  const time = new Intl.DateTimeFormat(locale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  });
  const sections = threads.map((thread) =>
    [
      ...threadHead(thread, locale),
      ...thread.comments.map(
        (c) => `- ${words.comment(oneLine(c.authorName), time.format(new Date(c.createdAt)))}: ${listItemText(c.body)}`,
      ),
    ].join("\n"),
  );
  return sections.length > 0 ? `${sections.join("\n\n")}\n` : "";
}
