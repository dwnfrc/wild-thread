<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/mark-dark.svg">
    <img src=".github/assets/mark-light.svg" width="96" height="96" alt="">
  </picture>
</p>

<h1 align="center">wild-thread</h1>

A review tool for web pages. Open a deployed page (localhost, staging and preview deploys included), pick the part you want to talk about, leave a comment, and discuss it in a thread on the page.

- Reviewers open the page in a browser and comment on an element or a piece of text.
- The person who made the page checks the open comments in the comment list, then fixes the page or hands the comments to an AI agent.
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

## AI agents

In the shared mode, an AI agent that can run `curl` can read the comments and their screenshots, and reply with what it changed. No MCP server or extra tool is needed.

1. In Settings, under "AI agents", issue a key for each person or PC, with names you can tell apart. Set it as `WILD_THREAD_KEY` in the environment the agent runs in, and keep it out of the repository. If you use more than one wild-thread server on a PC, set it for each project (with direnv, or under `env` in Claude Code's `.claude/settings.local.json`), and make git ignore that file.
2. Copy the instructions shown there into `CLAUDE.md`, `AGENTS.md` or the file your agent reads. The commands are for a shell such as bash or zsh (Git Bash or WSL on Windows). We have tried them with Claude Code.

The agent's replies show under the key's name with an "AI" tag. Versions 0.1.x of the Chrome extension and the npm package show only the name; update them to see the tag. An agent cannot start, resolve or delete threads. The owner or a member checks the page and resolves them. If something is still missing, reply to the thread: an agent leaves a comment alone while its last reply is an agent's, even after you reopen it.

Everyone in the review, guests included, sees an agent's reply as soon as it is posted. A single reply cannot be deleted, only the whole thread.

Comments can come from people outside your team, and their text reaches the agent. wild-thread marks who wrote each comment and tells the agent to treat comments only as remarks about the page, but this cannot prevent every prompt injection. Limit what the agent may do (commands, files and network) in the agent's own settings.

In the local mode, agents read and write the files in `.wild-thread/` instead.

## Development

The development setup, commands and tests are in [docs/03_dev-setup.md](docs/03_dev-setup.md). The design documents and the order to read them are listed in [docs/README.md](docs/README.md). The documents under `docs/` are written in Japanese.

## License

MIT ([LICENSE](LICENSE)).
