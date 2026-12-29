# Changelog

Changes in each version. Each version's section starts with "## <version>" (the release steps are in `docs/04_deployment-procedure.md`).

## 0.1.4

- On-page screens: "Comment list" in the mark's menu (it was "All comments") opens a panel on the page, at the right edge or, on a phone, from the bottom. It lists the page's comments from top to bottom: the open ones, the resolved ones or all. Choosing one scrolls to its place and opens its thread there. The arrow at the top of the panel opens the list in the admin, as the menu item did before.
- On-page screens: after a move to another page inside a single-page app, that page's own comments show. Those of the page before used to stay instead.
- On-page screens: an open thread or comment field no longer jumps to the top left corner when the page hides or removes its place. The pin of a comment on text comes back after the page draws that text again. Resolving a comment no longer closes another thread opened in the meantime. Switching to another tab and back with the focus on the mark or a pin no longer closes the open thread and loses the reply begun in it.
- On-page screens: on a touch screen, choosing "Add comment" no longer picks whatever lies under the menu as the place. Choosing a menu item with Space no longer scrolls the page.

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
