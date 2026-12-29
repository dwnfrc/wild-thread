// What /agent/comments answers (02-01, section 5). Guests write some of this text, and an agent acts on what it reads:
// whatever a person wrote stays inside its own line or behind ">", so that it cannot pass for the server's words
// (who wrote a comment, the next comment).
import type { Locale, StatusFilter, Thread } from "@wild-thread/contract";
import { dictionaries } from "@wild-thread/i18n";
import { threadHead } from "../rpc/markdown";

/** Who wrote a comment: the person's role, an AI agent, or nobody known (an import). */
export type AuthorKind = "owner" | "member" | "guest" | "agent" | "imported";

/** `kinds` holds the author kind of each comment, by comment ID. */
export type AgentThread = { thread: Thread; kinds: ReadonlyMap<string, AuthorKind> };

/** Everything some reader may take for the end of a line (U+001C to U+001E: Python's splitlines). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what it looks for
const lineBreak = /\r\n|[\n\r\v\f\x1c-\x1e\u0085\u2028\u2029]/;

/** Stricter than the export's: no control character stays, since a terminal's could overwrite the server's lines. */
const oneLine = (text: string) => text.replace(/[\s\p{Cc}]+/gu, " ").trim();

const quoted = (body: string) =>
  body
    .split(lineBreak)
    .map((line) => line.replace(/[^\P{Cc}\t]/gu, " "))
    .map((line) => (line === "" ? "  >" : `  > ${line}`));

/** UTC to the second: an agent sends no time zone. */
const instant = (iso: string) => iso.replace(/\.\d+Z$/, "Z");

/** One thread: its heading and lines as in the Markdown export, then its comments. */
export function renderAgentThread({ thread, kinds }: AgentThread, locale: Locale): string {
  const words = dictionaries[locale].transfer.agent;
  const { anchor } = thread;
  const safe: Thread = {
    ...thread,
    pagePath: oneLine(thread.pagePath),
    anchor: { ...anchor, selector: oneLine(anchor.selector), text: oneLine(anchor.text) },
  };
  const lines = [
    ...threadHead(safe, locale, (status) => (thread.anchorStatus === "lost" ? words.lost(status) : status)),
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
  const scope = filter.pagePath === undefined ? count : words.onPage(oneLine(filter.pagePath), count);
  const title = `# ${words.title(oneLine(filter.projectName), scope)}\n`;
  if (threads.length === 0) return `${title}\n${words.none}\n`;
  return [title, `${words.caution}\n${words.legend}\n`, ...threads.map((one) => renderAgentThread(one, locale))].join(
    "\n",
  );
}
