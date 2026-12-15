// What the Chrome extension (apps/extension) draws with (02-01 section 2, flow 3): the page's own drawing and the
// helpers around it. The npm package's API is index.ts; this entry is for the extension in this repository only.
export { matchSiteUrl } from "@wild-thread/contract/site-url";
export { type Api, createApi, fetchScreenshot, isUnreachable, logError, reasonOf } from "./api";
export { isFilePage, type Skip, shouldDraw } from "./eligibility";
export { clearHash, readHash } from "./hash";
export { captureFromScreen } from "./screenshot";
export { type Drawn, draw } from "./start";
export type { SiteMemory } from "./storage";
