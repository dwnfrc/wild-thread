// Input limits of 02-01, section 5, as plain numbers: the schemas check them, and the screens set them as maxlength
// (design-spec 6.10). This file has no imports, so the page-side bundle can take the numbers without Zod.

export const commentBodyMax = 5000;
export const personNameMax = 40;
export const projectNameMax = 80;
export const agentKeyNameMax = 40;
export const emailMax = 254;
export const passwordMin = 8;
export const passwordMax = 128;
/** Page paths, site URLs, return addresses and page origins. */
export const urlMax = 2048;

export const screenshotMaxBytes = 2 * 1024 * 1024;
export const importMaxBytes = 5 * 1024 * 1024;
export const reportAnchorsMax = 100;
