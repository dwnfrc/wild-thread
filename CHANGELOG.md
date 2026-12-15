# Changelog

Changes in each version. Each version's section starts with "## <version>" (the release steps are in `docs/04_deployment-procedure.md`).

## 0.1.3

- On-page screens: pins stay on the screen when their place reaches its edge, and pins that would cover each other sit side by side. The comment field and a pin's thread stay on the screen, over the place when there is no room beside it. Focusing or clicking a pin that is in view no longer scrolls the page, so the first click opens its thread.
- Admin: the browser tab shows the wild-thread mark as its favicon.
- Chrome extension: the toolbar and the extensions page show the wild-thread mark instead of a letter.

## 0.1.2

- The READMEs on GitHub and npm show the wild-thread mark at the top. No changes to the server, the on-page screens or the extension.

## 0.1.1

The first release. 0.1.0 went out on npm only, with a Japanese README; use 0.1.1.

- Server: the API, the admin (comment list, settings, log in, join, get started), `/overlay.js` and the fonts, in one Docker image. Two modes: shared (with sign-in) and local (this PC only, no sign-in, comments kept as files in the repository's `.wild-thread/`).
- On-page screens: on pages that match the site URLs, pick a place, comment, reply and resolve. Added with a script tag (`/overlay.js`) or the npm package (`init({ server })`).
- Chrome extension: the same on-page screens on pages without the script tag or the package.
