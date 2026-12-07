# Development

Needs Bun 1.4 and, for the browser tool, a local Chrome or Chromium.

```sh
bun install
bun run dev
```

`bun run dev` starts every workspace's dev script in parallel: core on `127.0.0.1:8792`, the box daemon on `127.0.0.1:8793` over `.dev/data/work`, and Vite on `127.0.0.1:5173`. Open core's address, `http://localhost:8792`: core proxies the web app to Vite (hot reload included), serves `/api`, and sends `p<port>.localhost:8792` to that port on this machine, the same router as the image. Data lives in `.dev/data`; delete the folder to start over.

- The first password: `bun core/src/cli.ts password show`.
- `CORTEX_OLLAMA_URL=http://localhost:11434 bun run dev` adds that Ollama as the first provider, so setup can be skipped.
- On macOS the development box runs each command under `sandbox-exec` so it cannot write the skills folder. On Linux there is no such sandbox and the box logs a warning.
- `/gallery` (development builds only) shows every screen state with fixture data, for checking layouts at 390, 768 and 1280 px in both themes.

## Checks

| Command | Does |
|---|---|
| `bun test` | Every test, offline: core with fake ports, the box daemon, the reducer, web components with happy-dom. |
| `bun run typecheck` | `tsc --noEmit` for each workspace and the service worker. |
| `bun run lint` | Biome: lint and formatting, without writing. `bun run format` writes the formatting. |
| `bun run docs:check` | Fails when `docs/reference.md` is stale; `bun run docs:gen` rewrites it. |
| `bun run check` | Lint, typecheck and docs check. |

Live tests call a real model and are skipped unless asked for: `CORTEX_LIVE_REVIEW=1 bun test core/test/live` runs the reviewer against the 49-call fixture (`REVIEW_URL` and `REVIEW_MODEL` choose the server and model). `CORTEX_LIVE_IMAP=imap://user@127.0.0.1:3143 IMAP_PASS=... bun test core/test/live/mail.test.ts` runs the mail adapter against a real IMAP server, such as a GreenMail container.

The browser test in `core/test/browserEgress.test.ts` drives a real Chromium when one is installed, and is skipped otherwise.

## Images

```sh
docker compose up --build -d --wait
```

builds the image from the checkout (`cortex:<project>`) and runs it as core and box; `compose.yml` is the only compose file. `docker run -p 127.0.0.1:8798:8792 -v cortex-test:/data cortex:<project>` runs `cortex all`, both in one container. Add `-p <name>` to keep a test stack's images and volumes apart from a real one, and `CORTEX_PORT` to move it off 8791.

## Conventions

- Dependencies are pinned exactly, and each version was published at least 7 days before it is added.
- Comments are one line explaining a non-obvious why.
- UI copy says what a thing is or does, in sentence case, with no first person and no emoji; icons are lucide.
- Every screen works from 390 px wide.
