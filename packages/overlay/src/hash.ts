// `#wild-thread=<thread id>&wild-thread-code=<code>` (02-01, section 2): which thread to open, and a login code to
// exchange for a token. Either part may come alone. The page reads them once and takes them off the URL, so that a
// reload, a bookmark or a shared link carries neither.

export type HashRequest = { threadId: string | null; code: string | null };

const threadKey = "wild-thread";
const codeKey = "wild-thread-code";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the hash asks for; null when it carries neither part. The thread id is lower-cased (02-01, section 5). */
export function readHash(hash: string): HashRequest | null {
  if (!hash.startsWith("#")) return null;
  const params = new URLSearchParams(hash.slice(1));
  if (!params.has(threadKey) && !params.has(codeKey)) return null;
  const thread = params.get(threadKey);
  const code = params.get(codeKey);
  return {
    threadId: thread && uuid.test(thread) ? thread.toLowerCase() : null,
    code: code ? code : null,
  };
}

/**
 * The hash without wild-thread's parts ("" when nothing else is left). The other parts are kept as they were written,
 * not re-encoded, since the page may read them itself.
 */
export function hashWithout(hash: string): string {
  if (!hash.startsWith("#")) return hash;
  const ours = (part: string) => {
    const raw = part.split("=")[0] ?? "";
    let key = raw;
    try {
      key = decodeURIComponent(raw.replaceAll("+", " "));
    } catch {
      // A broken escape is not one of ours; keep the part.
    }
    return key === threadKey || key === codeKey;
  };
  const rest = hash
    .slice(1)
    .split("&")
    .filter((part) => part !== "" && !ours(part));
  return rest.length > 0 ? `#${rest.join("&")}` : "";
}

/**
 * Replaces the current history entry's URL with one whose hash no longer has wild-thread's parts. The URL is absolute:
 * a relative one would resolve against a page's <base href>, or read a path starting with "//" as a host.
 */
export function clearHash(loc: Location = location, hist: History = history): void {
  const url = new URL(loc.href);
  url.hash = hashWithout(loc.hash);
  hist.replaceState(hist.state, "", url.href);
}
