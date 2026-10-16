# Cortex

A personal, single-user autonomous agent that works with local or hosted models. Give it a goal and it works in the background: running commands and editing files in its own container, using your connected services (Notion, Gmail, GitHub and others), scheduling itself to wake up later. You review the results, and approve the calls that need you.

TypeScript and Bun end to end: a Hono API, a React Router SPA, SQLite, and [Pi Durable](https://github.com/earendil-works/pi) as the agent runtime, behind a port so it can be swapped. It runs as three containers: `app` (API, vault, run store, scheduler), `box` (the one container where files live and commands run) and `web` (Caddy: serves the frontend and proxies `/api/*`). See [docs/architecture.md](docs/architecture.md).

## Run

```bash
docker compose up -d
```

No `.env` is required: `CORTEX_VAULT_PASSWORD` and `EXEC_TOKEN` are generated on first boot and kept under `data/`. Copy `.env.example` to `.env` only to set either explicitly or to configure an optional setting such as `CORTEX_PUBLIC_URL`.

Open http://localhost:8791 and log in with the generated password (`docker compose logs app 2>&1 | grep "generated one"`; change it in Settings). Then add your provider's API key under **Vault** with the key name the provider's Settings entry names (the default Ollama Cloud provider uses `LLM_API_KEY`). Any OpenAI-compatible endpoint works the same way, and local Ollama models are added as a provider in **Settings → Models**.

For auto mode, pull the decision model on an Ollama server: `ollama pull tev1` (see [docs/operations.md](docs/operations.md#ollama-and-the-decision-model)). `docker compose --profile ollama up` also starts an Ollama container.

## Using it

- **Chat.** The sidebar lists chats grouped by project. A chat's header shows its status, a Strict | Auto switch, the model and the project. Tool calls are collapsed rows; a call that needs you appears as a card with the command and Approve and Decline. Send a message while the agent is working to steer it; Stop ends the work.
- **Projects.** A project is a folder with files every chat in it can use, plus a folder per chat. Move a chat in or out at any time while it is not running.
- **Files.** Drop, paste or pick files into the composer; they land in the chat's folder. The Files panel shows the chat's files and its project's.
- **Connections.** Connect a service once; the agent searches and calls its tools. Each tool is set to allow, ask or deny.
- **Schedule.** Cron jobs start unattended chats. The agent can propose a job; it does nothing until you approve it.
- **Inbox.** What needs you, what is running and what changed while you were away.
- **Apps.** Small web apps the agent builds; you approve them and they are published on your tailnet ([operations](docs/operations.md#apps-and-tailscale)). Push notifications are in Settings.
- **Vault.** Secrets, with a switch per secret for whether commands may use it.

## Develop

`bun install`, then run the box (`bun run exec/src/server.ts`), the API (`cd app && CORTEX_DATA_DIR=/tmp/cortex-dev BOX_URL=http://localhost:8104 bun run src/server.ts`) and the web app (`cd web && bun run dev`, http://localhost:5173, which proxies `/api` to port 8102). Use a separate `CORTEX_DATA_DIR`: the default `data/` is the one the Docker stack uses. `bun test` from the repo root runs everything; `bun run test:offline` skips live-model tests.

## Safety model

- **Strict mode** asks before every shell command and every change made through a connection. It is a guarantee that you see each of them first.
- **Auto mode** lets a small decision model choose which calls ask. It is not a security boundary.
- **The box** holds only the workspace and an access token for `app`. It has open network access and no Docker socket. What limits a hijacked agent is what is in the workspace.
- **Secrets** are either app-only (model keys, connection tokens: never visible to commands) or shell secrets you switch on per entry, which a command receives only by naming them. There is no output scrubber: a command that prints a secret keeps it in the chat record. Use narrow tokens.
- **Unattended runs** (scheduled jobs, heartbeats) cannot ask. A call that needs approval is denied, and the agent may report that it is blocked, which notifies you.
- **Crashes and sleep.** The run record is durable. A run interrupted by a restart or a sleeping machine continues on its own.

## Docs

| Doc | Covers |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Containers, runtime port, state, approvals, secrets, projects. Update when `app/src/runtime`, `policy`, `box`, `workspace` or `exec` change. |
| [docs/operations.md](docs/operations.md) | Configuration, Ollama, updating, side-by-side trial, backup, upgrading from the previous design. Update when `config.toml`, Docker files or `.env.example` change. |
| [docs/reference.md](docs/reference.md) | Generated config, env var and route reference. Run `bun run docs:gen`. |
| [docs/extending.md](docs/extending.md) | Skills, connections, built-in tools, runtime adapters. |
| [docs/gotchas.md](docs/gotchas.md) | Implementation details that caused bugs. |
| [docs/conventions.md](docs/conventions.md) | Code and test conventions. |
| [docs/checklist.md](docs/checklist.md) | Manual end-to-end checks. |
| [docs/roadmap.md](docs/roadmap.md) | Open work. |
| [AGENTS.md](AGENTS.md) | Rules for AI agents working on this repo. |
