// The admin's screens by path (02-01, section 4). Small enough not to need a router library: the path and query in a
// signal, moved by pushState and the browser's back and forward.
import { createSignal } from "solid-js";

export type Location = { path: string; query: URLSearchParams };

const read = (): Location => ({ path: window.location.pathname, query: new URLSearchParams(window.location.search) });

const [current, setCurrent] = createSignal<Location>(read(), { equals: false });
window.addEventListener("popstate", () => setCurrent(read()));

export const currentLocation = current;

/** Goes to `to` (a path with an optional query) inside the admin. */
export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (options.replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  setCurrent(read());
}
