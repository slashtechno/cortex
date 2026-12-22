# Development

Needs Bun 1.4 and, for the browser tool, a local Chrome or Chromium.

```sh
bun install
bun run dev
```

`bun run dev` starts core on `127.0.0.1:8792`, the box daemon on `127.0.0.1:8793` over `.dev/data/work`, and Vite. Open `http://localhost:8792`: core proxies the web app to Vite, serves `/api`, and sends `p<port>.localhost:8792` to that port, the same router as the image. Data lives in `.dev/data`; delete it to start over.

- The first password: `bun core/src/cli.ts password show`. `CORTEX_OLLAMA_URL=http://localhost:11434 bun run dev` adds that Ollama as the first provider.
- On macOS the development box runs each command under `sandbox-exec` so it cannot write the skills folder; on Linux it logs a warning instead.
- The extension in `extension/` is built with the web app. After a change, run `bun run --cwd extension build`, and press Reload on `extension/dist` in `chrome://extensions`.
- `bun test` runs every test offline; `bun run check` runs Biome, `tsc` per workspace and the docs check; `bun run format` writes formatting; `bun run docs:gen` rewrites `docs/reference.md`.
- Live tests are skipped unless asked for: `CORTEX_LIVE_REVIEW=1 bun test core/test/live` runs the reviewer against the 49-call fixture (`REVIEW_URL` and `REVIEW_MODEL` choose the server and model); `CORTEX_LIVE_IMAP=imap://user@127.0.0.1:3143 IMAP_PASS=... bun test core/test/live/mail.test.ts` runs the mail adapter against a real IMAP server; `CORTEX_LIVE_CHROMIUM=<path to Chromium or Chrome for Testing> bun test core/test/live/userBrowser.test.ts` runs the extension in that browser, on a throwaway profile.
- A test stack: `docker compose -p <name> up --build -d --wait` with `CORTEX_PORT` set keeps its own image (`cortex:<name>`) and volumes.
- README screenshots: with `bun run dev` stopped, `SHOTS_MODEL=gemma4:31b-cloud bun scripts/screenshots.ts` runs real tasks on a temporary data folder and writes `docs/images/`, light and dark. A model reply is not the same twice, so read the images before committing them.
