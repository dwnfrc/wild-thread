// Origins of this PC (ADR-024). The local server accepts requests only from these, and the page-side code draws
// on them without site URLs, so both use this function.

const localHostnames = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether a Host header names this PC: localhost, 127.0.0.1 or [::1], with any port. */
export function isLocalHost(host: string): boolean {
  if (!URL.canParse(`http://${host}`)) return false;
  const url = new URL(`http://${host}`);
  // A Host with a path, credentials or the like is not a plain host[:port].
  const plain = url.pathname === "/" && url.search === "" && url.hash === "" && url.username === "" && !url.password;
  return plain && !host.includes("/") && localHostnames.has(url.hostname);
}

/**
 * The origin of `value` when it is an http(s) URL whose hostname is exactly localhost, 127.0.0.1 or [::1], with any
 * port; null otherwise. The hostname is compared after parsing, so http://localhost.example.com and
 * http://127.0.0.1.nip.io are not this PC, and neither is "null" (a file:// page or a sandboxed iframe).
 */
export function localOriginOf(value: string): string | null {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  return localHostnames.has(url.hostname) ? url.origin : null;
}
