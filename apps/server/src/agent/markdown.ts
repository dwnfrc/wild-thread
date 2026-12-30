// What /agent/comments answers (02-01, section 5). Guests write some of this text, and an agent acts on what it reads:
// whatever a person wrote stays inside its own line or behind ">", so that it cannot pass for the server's words
// (who wrote a comment, the next comment).
import type { Locale, StatusFilter, Thread } from "@wild-thread/contract";
import { agentReplyEnd, type Dictionary, dictionaries } from "@wild-thread/i18n";
import { codeSpan, threadHead } from "../rpc/markdown";

/** Who wrote a comment: the person's role, an AI agent, or nobody known (an import). */
export type AuthorKind = "owner" | "member" | "guest" | "agent" | "imported";

/** `kinds` holds the author kind of each comment, by comment ID. */
export type AgentThread = { thread: Thread; kinds: ReadonlyMap<string, AuthorKind> };

/** Everything some reader may take for the end of a line (U+001C to U+001E: Python's splitlines). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what it looks for
const lineBreak = /\r\n|[\n\r\v\f\x1c-\x1e\u0085\u2028\u2029]/;

/** A character people can see. */
const seen = String.raw`[^\s\p{C}\p{DI}]`;

/** What scripts, names and emoji need of the characters no screen shows, only where they need it. */
const needed = [
  // The three flags that are spelled with tags.
  String.raw`\p{RGI_Emoji_Tag_Sequence}`,
  // A variation selector after a character that has variants of its kind: an emoji, a kanji, a Mongolian letter.
  String.raw`(?<=\p{Emoji})[\ufe0e\ufe0f]`,
  String.raw`(?<=\p{Ideo})[\u{e0100}-\u{e01ef}]`,
  String.raw`(?<=\p{sc=Mong})[\u180b-\u180d\u180f]`,
  // A joiner after a character people can see.
  String.raw`(?<=${seen}\p{VS}?)\p{Join_C}`,
].join("|");

/**
 * Characters no screen shows, in which a guest could hide words from the people who read the comment: tags,
 * zero-width characters, direction marks and the like.
 */
const unseen = new RegExp(String.raw`(${needed})|[\p{DI}\u070f\ufff9-\ufffc\u{1d159}]`, "gv");

/** A kanji takes any of 240 selectors, room for a hidden byte each. A text of people's names has only a few of them. */
const kanjiSelector = /[\u{e0100}-\u{e01ef}]/gu;
const maxKanjiSelectors = 8;

/** The word that ends a reply in the settings' command, also with what `unseen` leaves between its letters. */
const replyEnd = new RegExp(Array.from(agentReplyEnd).join(String.raw`[\p{Cf}\p{DI}]*`), "gu");

/** What people wrote as they could see it, and without the word that ends a reply. */
const written = (text: string) => {
  const shown = text.replace(unseen, "$1");
  const few = (shown.match(kanjiSelector)?.length ?? 0) <= maxKanjiSelectors;
  return (few ? shown : shown.replace(kanjiSelector, "")).replace(replyEnd, agentReplyEnd.replaceAll("_", " "));
};

/**
 * A page's path in which every character that means something to a shell or in a query is escaped. The settings tell
 * agents to add a path to a command, and a guest chooses the path a thread is stored under. The page filter finds the
 * same page with it (handler.ts).
 */
const urlPath = (path: string) =>
  path
    .replace(/[^\w\-.~/%:@+,=]/gu, (c) => Buffer.from(c).toString("hex").toUpperCase().replace(/../g, "%$&"))
    .replaceAll(agentReplyEnd, agentReplyEnd.replaceAll("_", "%5F"));

/** Stricter than the export's: no control character stays, since a terminal's could overwrite the server's lines. */
const oneLine = (text: string) =>
  written(text)
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();

const quoted = (body: string) =>
  written(body)
    .split(lineBreak)
    .map((line) => line.replace(/[^\P{Cc}\t]/gu, " "))
    .map((line) => (line === "" ? "  >" : `  > ${line}`));

/** UTC to the second: an agent sends no time zone. */
const instant = (iso: string) => iso.replace(/\.\d+Z$/, "Z");

/**
 * Which of the same words on the page a comment is about. The page decides by the text around them before the element
 * (packages/anchoring), so the agent gets both.
 */
function textPlace(anchor: Thread["anchor"], words: Dictionary["transfer"]["agent"]): string[] {
  const [before, after] = [oneLine(anchor.prefix ?? ""), oneLine(anchor.suffix ?? "")];
  return [
    ...(before || after ? [`- ${words.around(before, after)}`] : []),
    `- ${words.holder(codeSpan(oneLine(anchor.selector)))}`,
  ];
}

/** One thread: its heading and lines as in the Markdown export, then its comments. */
export function renderAgentThread({ thread, kinds }: AgentThread, locale: Locale): string {
  const words = dictionaries[locale].transfer.agent;
  const { anchor } = thread;
  const safe: Thread = {
    ...thread,
    pagePath: urlPath(thread.pagePath),
    anchor: { ...anchor, selector: oneLine(anchor.selector), text: oneLine(anchor.text) },
  };
  const lines = [
    ...threadHead(safe, locale, (status) => (thread.anchorStatus === "lost" ? words.lost(status) : status)),
    ...(anchor.kind === "text" ? textPlace(anchor, words) : []),
    ...(thread.hasScreenshot ? [`- ${words.screenshot}`] : []),
    ...thread.comments.flatMap((c) => {
      const kind = kinds.get(c.id);
      if (!kind) throw new Error(`comment ${c.id} has no author kind`);
      return [`- [${words.author[kind]}] ${instant(c.createdAt)} ${oneLine(c.authorName)}`, ...quoted(c.body)];
    }),
  ];
  return `${lines.join("\n")}\n`;
}

export function renderAgentComments(
  threads: AgentThread[],
  filter: { projectName: string; status: StatusFilter; pagePath?: string },
  locale: Locale,
): string {
  const words = dictionaries[locale].transfer.agent;
  const count = words.count[filter.status](threads.length);
  const scope = filter.pagePath === undefined ? count : words.onPage(urlPath(filter.pagePath), count);
  const title = `# ${words.title(oneLine(filter.projectName), scope)}\n`;
  if (threads.length === 0) return `${title}\n${words.none}\n`;
  return [title, `${words.caution}\n${words.legend}\n`, ...threads.map((one) => renderAgentThread(one, locale))].join(
    "\n",
  );
}
