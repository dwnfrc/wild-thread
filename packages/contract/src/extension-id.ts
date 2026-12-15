// The Chrome extension's addresses (ADR-007), read the same way by the server, the admin and the tests.

/** The ID the extension's key fixes (apps/extension/wxt.config.ts); the server lets it sign in by default. */
export const distributedExtensionId = "ebdmeajbnfgkeclbobifipolnaficofo";

/** The extension whose sign-in window returns to `hostname` (<ID>.chromiumapp.org), or null. */
export function extensionOfReturnHost(hostname: string): string | null {
  return /^([a-p]{32})\.chromiumapp\.org$/.exec(hostname)?.[1] ?? null;
}
