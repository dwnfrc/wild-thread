<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/mark-dark.svg">
    <img src=".github/assets/mark-light.svg" width="96" height="96" alt="">
  </picture>
</p>

<h1 align="center">wild-thread</h1>

A review tool for web pages. Open a deployed page (localhost, staging and preview deploys included), pick the part you want to talk about, leave a comment, and discuss it in a thread on the page.

- Reviewers open the page in a browser and comment on an element or a piece of text.
- The person who made the page checks the open comments in the comment list, then fixes the page or exports the comments for an AI agent.
- When the fixed page is opened, each comment shows at the same place. A comment whose place cannot be found is kept and marked "Target not found".

You run the server yourself. It works in one of two modes:

- Shared: team members and clients comment too, with invite links and sign-in.
- Local: comments on pages under development on your own PC, without sign-in. They are saved as files in `.wild-thread/` of the repository you work in, and git shares them with your team.

The screens are in English and Japanese, following the browser's language.

## Usage

How to run the server is in section 4 of [docs/04_deployment-procedure.md](docs/04_deployment-procedure.md). Once it runs, open its URL in a browser and create the project with "Get started". In the shared mode, add the origins of the pages to review under "Site URLs" in Settings. In the local mode, pages opened at this PC's addresses need no setting.

There are three ways to show the comments on a page. Each shows them only on pages that match the site URLs.

### Script tag

```html
<script src="https://wild-thread.example.com/overlay.js" defer></script>
```

Point `src` at your own server.

### npm package

```bash
npm install wild-thread
```

```js
import { init } from "wild-thread";

init({ server: "https://wild-thread.example.com" });
```

### Chrome extension

Works without adding anything to the page (desktop Chrome only). How to install it is under "Chrome 拡張を入れる" in section 4 of [docs/04_deployment-procedure.md](docs/04_deployment-procedure.md).

## Development

The development setup, commands and tests are in [docs/03_dev-setup.md](docs/03_dev-setup.md). The design documents and the order to read them are listed in [docs/README.md](docs/README.md). The documents under `docs/` are written in Japanese.

## License

MIT ([LICENSE](LICENSE)).
