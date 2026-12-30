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

## Start the server

You need Docker. The commands are for a shell such as bash or zsh (WSL on Windows).

### Shared

This command starts a server that can be reached only from the same machine. To let other people in, change it as described below the steps.

```bash
docker run -d --name wild-thread \
  -p 127.0.0.1:4310:4310 \
  -e PUBLIC_URL=http://localhost:4310 \
  -v wild-thread-data:/data \
  --restart unless-stopped \
  --log-opt max-size=10m --log-opt max-file=5 \
  ghcr.io/dwnfrc/wild-thread:latest
```

1. Open http://localhost:4310 and create the project with "Get started". A server has one project, and whoever creates it becomes the owner.
2. In Settings, add the origins of the pages to review under "Site URLs", such as `https://staging.example.com`, or `https://*-myteam.vercel.app` for preview deploys.

To let other people in, put the server behind an HTTPS reverse proxy (such as Caddy) or Cloudflare Tunnel that forwards to `http://127.0.0.1:4310`. In the command, keep `-p` as it is, so that nobody can bypass the proxy, and make two changes:

- Set `PUBLIC_URL` to the server's own `https://` URL, and open that URL in step 1.
- Add `-e TRUSTED_PROXIES=<address>` with the proxy's address as the container sees it. This is `172.17.0.1` if the proxy runs on the same Linux machine, outside a container, and Docker uses its default network. Without the right address, everyone shares one limit on sign-in attempts.

Do step 1 right after you start the server, before someone else does. Then invite the others with the links under "Invite links" in Settings.

### Local

Run this in the folder of the repository you work in:

```bash
mkdir -p .wild-thread
docker run -d --name wild-thread-local \
  -p 127.0.0.1:4310:4310 \
  --user "$(id -u):$(id -g)" \
  -e WILD_THREAD_MODE=local \
  -v "$PWD/.wild-thread:/data" \
  --restart unless-stopped \
  ghcr.io/dwnfrc/wild-thread:latest
```

Open http://localhost:4310 and create the project with "Get started". Comments show only on pages opened at `localhost`, `127.0.0.1` or `[::1]`, such as `http://localhost:5173`. You do not have to add these pages under "Site URLs".

- Commit `.wild-thread/` to share the comments. Until you do, `git clean -fd` and `git stash -u` remove them.
- The files contain text and screenshots from your pages. In a public repository anyone can read them, and deleted ones stay in the git history.
- Keep `127.0.0.1:` in `-p`. Without it, other machines can reach the server, and this mode has no sign-in.
- For another repository, start another container with its own name and port (such as `-p 127.0.0.1:4311:4310`), and use the script tag or the npm package with that port in its pages. Otherwise their comments are saved in this repository. The Chrome extension connects to only one server.

### Upgrading

The data is kept outside the container, in the `wild-thread-data` volume or in `.wild-thread/`. Read [CHANGELOG.md](CHANGELOG.md), back up the data and remove the old container:

```bash
docker exec wild-thread bun run backup   # saved in the volume, under /data/backups
docker pull ghcr.io/dwnfrc/wild-thread:latest
docker stop wild-thread && docker rm wild-thread
```

Then run the same `docker run` command again. In the local mode, commit `.wild-thread/` instead of making a backup, use the name `wild-thread-local`, and run the commands in the same folder as before.

Backups and going back to an earlier version are described in [docs/05_operation-runbook.md](docs/05_operation-runbook.md) and [docs/04_deployment-procedure.md](docs/04_deployment-procedure.md), and the other environment variables in [docs/03_dev-setup.md](docs/03_dev-setup.md), all in Japanese.

## Show the comments on a page

Set up one of the three ways below. Each works only on pages that match the site URLs or, in the local mode, on pages opened at `localhost`. Then open a page, click the wild-thread mark at the bottom right and choose "Add comment" (in the shared mode, "Log in" first).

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

Works without adding anything to the page (desktop Chrome only). It is not in the Chrome Web Store, so you load it from a folder on your PC.

1. Download `wild-thread-extension-<version>.zip` from the [latest release](https://github.com/dwnfrc/wild-thread/releases/latest) and extract it into a new folder, in a place where it can stay.
2. Open `chrome://extensions`, turn on "Developer mode", click "Load unpacked" and choose that folder.
3. Click the wild-thread icon in the toolbar (or under the puzzle-piece button), enter the server's URL and click "Save". Reload the pages that were already open.

Do not move, rename or delete the folder, and leave "Developer mode" on. Otherwise the extension stops working.

Chrome does not update it by itself. To update, repeat steps 1 and 2 with the new zip, then reload the open pages. The new version replaces the old one and keeps the server's URL and your sign-in. Do not click "Remove" first, because that deletes both. You can delete the old folder afterwards.

The extension connects to one server at a time. In the shared mode, it does not show on pages that match only a site URL with `*`. Use the script tag or the npm package there. After you add a site URL in Settings, click the extension's icon and reload the page. Otherwise the change can take up to an hour to reach the extension.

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
