# Development

Needs the Bun version in `package.json` and, for the browser tool, a local Chrome or Chromium.

```sh
bun install
bun run dev
```

`bun run dev` starts core on `127.0.0.1:8792`, the box daemon on `127.0.0.1:8793` over `.dev/data/work`, and Vite. Open `http://localhost:8792`: core proxies the web app to Vite, serves `/api`, and sends `p<port>.localhost:8792` to that port, the same router as the image. Data lives in `.dev/data`; delete it to start over.

- The first password: `bun core/src/cli.ts password show`. `CORTEX_OLLAMA_URL=http://localhost:11434 bun run dev` adds that Ollama as the first provider.
- On macOS the development box runs each command under `sandbox-exec` so it cannot write the skills folder; on Linux it logs a warning instead.
- The extension in `extension/` is built with the web app. After a change, run `bun run --cwd extension build`, and drag `web/public/cortex-extension.zip` onto `chrome://extensions`.

## Commands

| Command | What it does |
|---|---|
| `bun run test` | Runs every test, offline |
| `bun run check` | Biome, types and the docs check |
| `bun run format` | Writes formatting |
| `bun run docs:gen` | Rewrites `docs/reference.md` |
| `docker compose -p <name> up --build -d --wait` | A test stack with its own image and volumes; set `CORTEX_PORT` |

## Live tests

These need something real, so `bun test` skips them until a variable is set.

| Tests | Command |
|---|---|
| The reviewer (`REVIEW_URL` and `REVIEW_MODEL` choose the model) | `CORTEX_LIVE_REVIEW=1 bun test core/test/live` |
| Mail, against an IMAP server at a network address, not `localhost` | `CORTEX_LIVE_IMAP=imap://user@192.0.2.10:3143 IMAP_PASS=... bun test ./core/test/live/mail.test.ts` |
| The extension, in Chromium or Chrome for Testing | `CORTEX_LIVE_CHROMIUM=<path> bun test ./core/test/live/userBrowser.test.ts` |

## README screenshots

Needs openssl, Ollama with the model, and `bunx playwright-core install chromium` (Chrome loads no extension for a script). With `bun run dev` stopped, `SHOTS_MODEL=gemma4:31b-cloud bun scripts/screenshots.ts` runs real tasks on a temporary data folder and writes `docs/images/`. A model never replies the same way twice, so look at the images before committing them.
