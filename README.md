# Cortex

A self-hosted agent for one person. It triages an inbox, edits Notion, researches, and writes small apps that run until you stop them, with local models or hosted ones. It runs on a laptop that sleeps, a home server or a VPS.

- **Tasks** run commands and edit files in one sandboxed workspace container. Strict mode asks before every command and change; Auto mode asks only when rules or a reviewer model flag a call.
- **Scheduled** lists work set for later or on a repeat, optionally only when a page or a connection has something new; edit, pause or delete it there. Each run is a task of its own that Home shows with what it found; it works in its task's mode, and any step that would ask waits for your approval.
- **Files** shows every project and task folder: upload, preview, rename, move, copy, and restore from Trash.
- **Connections** add tools from MCP servers such as Notion, a mail account limited to the folders you choose (sending always asks), and read-only calendars.
- **Everything is visible**: files with their owner, running jobs and apps, every gate decision with who made it and why.
- **Durable**: nothing is held only in memory, so a restart or a dropped connection picks up where it left off.

## Quick start

Needs Docker with Compose v2.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up --build -d --wait
docker compose exec core cortex password show
```

Open `http://localhost:8791`, sign in with that password, and add a model: a local Ollama, Ollama Cloud, or any OpenAI-compatible server.

## Docs

- [Install](docs/install.md): a laptop, a home server, your own proxy, Tailscale, update and roll back
- [Operations](docs/operations.md): backups, restore, health, diagnostics
- [Security](docs/security.md): trust boundaries and what approvals guarantee
- [Architecture](docs/architecture.md)
- [Reference](docs/reference.md): environment, commands, limits, tools
- [Gotchas](docs/gotchas.md)

## Development

Needs Bun 1.4 and, for the browser tool, a local Chrome or Chromium.

```sh
bun install
bun run dev
```

`bun run dev` starts core on `127.0.0.1:8792`, the box daemon on `127.0.0.1:8793` over `.dev/data/work`, and Vite. Open `http://localhost:8792`: core proxies the web app to Vite, serves `/api`, and sends `p<port>.localhost:8792` to that port, the same router as the image. Data lives in `.dev/data`; delete it to start over.

- The first password: `bun core/src/cli.ts password show`. `CORTEX_OLLAMA_URL=http://localhost:11434 bun run dev` adds that Ollama as the first provider.
- On macOS the development box runs each command under `sandbox-exec` so it cannot write the skills folder; on Linux it logs a warning instead.
- `bun test` runs every test offline; `bun run check` runs Biome, `tsc` per workspace and the docs check; `bun run format` writes formatting; `bun run docs:gen` rewrites `docs/reference.md`.
- Live tests are skipped unless asked for: `CORTEX_LIVE_REVIEW=1 bun test core/test/live` runs the reviewer against the 49-call fixture (`REVIEW_URL` and `REVIEW_MODEL` choose the server and model); `CORTEX_LIVE_IMAP=imap://user@127.0.0.1:3143 IMAP_PASS=... bun test core/test/live/mail.test.ts` runs the mail adapter against a real IMAP server.
- A test stack: `docker compose -p <name> up --build -d --wait` with `CORTEX_PORT` set keeps its own image (`cortex:<name>`) and volumes.
