# Changelog

Changes in each version. Each version's section starts with "## <version>" (the release steps are in `docs/04_deployment-procedure.md`).

## 0.2.1

- Local mode: comments could be saved under another person's name. If someone switched to a branch without `.wild-thread/` while the server was running and committed `.wild-thread/` there, the server's working database (`.wild-thread/.local/`) was committed too. Anyone who then switched to that branch got this database instead of their own. The database now stays out of git on every branch, unless you add it with `git add -f`. The server no longer uses a database made by 0.2.0 or earlier, and deletes it when it starts.
- Local mode: "Get started" works on a branch that has comments but no `project.json`. Before, it always ended in "Can't connect to the server".
- Chrome extension: comments show on a page that Chrome loaded before you opened it (prerendering, for example while you were typing its address). Before, they showed only after a reload.
- Chrome extension: `chrome://extensions` no longer shows an "Errors" button after you sign in. The sign-in itself worked. If the button is still there after the update, click it and choose "Clear all".
- Upgrading the local mode: everyone who works in the repository needs to upgrade, with the steps under ["Upgrading" in the README](https://github.com/dwnfrc/wild-thread/blob/v0.2.1/README.md#upgrading). On a PC that stays on 0.2.0 or earlier, comments can still be saved under another person's name, and commenting can stop working after a pull and a restart. Start the new version first and enter your name again, then commit `.wild-thread/`. Until you enter your name, wild-thread does not show on your pages. Your comments are kept. "Open page" in the comment list works again after you add a comment on a page, or open the list with ↗ at the top of a page's "Comments" panel.
- Comments already saved under the wrong name keep it. To correct one, change `authorName` in its file under `.wild-thread/threads/`. A database that was committed stays in the git history. It contains no passwords or keys, but it can include the text of deleted comments and of comments on other branches.
- Upgrading the rest: for the Chrome extension, load the new zip from GitHub Releases. A shared server and the npm package work as in 0.2.0, so there is no need to upgrade them from 0.2.0.

## 0.2.0

- AI agents (shared mode): an agent that can run `curl` can read the comments and their screenshots, and reply with what it changed. The owner issues a key under "AI agents" in Settings, next to the instructions to paste into `CLAUDE.md` or `AGENTS.md`. A key works on the new `/agent` paths only, and an agent cannot start, resolve or delete threads. See "AI agents" in the README, which also says what to watch out for.
- On-page screens and admin: an agent's reply shows under the key's name with an "AI" tag. The npm package and the Chrome extension from 0.1.x show the name only. To see the tag, run `npm install wild-thread@latest`, or load the extension's new zip from GitHub Releases.
- Admin: after you log out, the browser's Back button no longer shows the pages you had open (comments, invite links, members).
- Admin: the hints inside empty fields are easier to read in the dark mode, and the buttons in the confirmations of Settings are as high as the other buttons there.
- Comments and names: invisible characters that change the direction of text are removed when they are saved, so that people and agents read a sentence in the same order.
- Upgrading: in the shared mode, back up first (`docker exec wild-thread bun run backup`). The server adds a table and a column to its database when it starts. Going back to 0.1.x needs no restore from the backup; agents' replies then show with the name only, and their keys do not work.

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
