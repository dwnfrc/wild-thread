import { matchSiteUrl, type SiteMemory, shouldDraw } from "wild-thread/extension";

/**
 * Whether the extension draws on a page of `origin` (02-01 section 2, flow 3): where the page's own script would, but
 * not on pages that match a site URL only through "*". Anyone can make such a page, and the extension's one token
 * would sign in there without the confirmation the page's script asks for first (ADR-020).
 */
export function extensionDraws(site: SiteMemory, origin: string, server: string): boolean {
  if (shouldDraw(site, origin, server) !== null) return false;
  return site.mode === "local" || matchSiteUrl(origin, site.siteUrls) === "exact";
}
