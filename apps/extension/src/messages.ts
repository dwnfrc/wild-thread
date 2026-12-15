// What the popup and the content script ask the background (02-01 section 2, flow 3), and what it answers. Messages
// go through chrome.runtime as JSON, so bodies travel as base64.

/** What the server said, or what was remembered of it when it could not be asked. */
export type Connection =
  /** No server URL saved yet. */
  | { state: "none" }
  | {
      state: "connected";
      server: string;
      mode: "shared" | "local";
      siteUrls: string[];
      /** Null before はじめる (needsSetup), except a local project.json's name. */
      projectName: string | null;
      needsSetup: boolean;
    }
  /** No answer: the last answer remembered for this server, if any. */
  | { state: "offline"; server: string; remembered: { mode: "shared" | "local"; siteUrls: string[] } | null }
  /** An answer that was not site.check's (not a wild-thread server, or LOCAL_ONLY from a local server). */
  | { state: "refused"; server: string; localOnly: boolean };

/** The sending page is one to draw on: for which server and mode, and whether the server answered just now. */
export type Visit = { server: string; mode: "shared" | "local"; reachable: boolean } | null;

export type RelayedRequest = { url: string; method: string; headers: [string, string][]; body: string | null };
export type RelayedResponse = { status: number; statusText: string; headers: [string, string][]; body: string | null };

export type LoginResult = "ok" | "cancelled" | "expired" | "unreachable";

/** From the popup (an extension page). */
export type PopupMessage =
  | { kind: "server" }
  /** site.check for the saved server; the answer is remembered. */
  | { kind: "check" }
  /** Saves a new server (an origin) and checks it. */
  | { kind: "connect"; server: string };

/** From a content script, about its own page. */
export type PageMessage =
  /** Whether to draw here; asks the server only when the page may be one (or what is remembered is an hour old). */
  | { kind: "visit" }
  /** A request to the saved server's /rpc or /screenshots, sent with the token in the shared mode. */
  | { kind: "fetch"; request: RelayedRequest }
  | { kind: "signedIn" }
  /** The menu's ログイン, in a window of the extension's own (launchWebAuthFlow). */
  | { kind: "login" }
  /** A token the content script got for the page's login code (ページで開く), for `server`. */
  | { kind: "keepToken"; server: string; token: string; expiresAt: string }
  /** The server refused the token. Also from an extension page: signing out has no button of its own. */
  | { kind: "forgetToken"; server: string }
  /** The sending tab as shown on the screen (a data URL), while it is the window's front tab. */
  | { kind: "capture" };

export type Message = PopupMessage | PageMessage;

export type Answer<M extends Message> = M extends { kind: "server" }
  ? string | null
  : M extends { kind: "check" } | { kind: "connect" }
    ? Connection
    : M extends { kind: "visit" }
      ? Visit
      : M extends { kind: "fetch" }
        ? RelayedResponse
        : M extends { kind: "signedIn" }
          ? boolean
          : M extends { kind: "login" }
            ? LoginResult
            : M extends { kind: "capture" }
              ? string
              : null;

/** Asks the background (send.ts); tests pass their own. */
export type Send = <M extends Message>(message: M) => Promise<Answer<M>>;

const chunk = 0x8000;

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
