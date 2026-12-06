# Cortex

A self-hosted agent for one person. It triages an inbox, edits Notion, researches, and writes small apps that run for a week, with local models or hosted ones. It runs on a laptop that sleeps, a home server or a VPS.

- **Tasks** run commands and edit files in one sandboxed workspace container. Strict mode asks before every command and change; Auto mode asks only when rules or a reviewer model flag a call.
- **Scheduled** lists the watches, follow-ups and routines, which you can edit, pause and delete; their results post to one thread on Home.
- **Files** shows every project and task folder: upload, preview, rename, move, copy, and restore from Trash.
- **Connections** add tools from MCP servers such as Notion, a mail account limited to the folders you choose (no sending), and read-only calendars.
- **Everything is visible**: files with their owner, running jobs and apps, every gate decision with who made it and why.
- **Durable**: nothing is held only in memory, so a restart or a dropped connection picks up where it left off.

## Quick start

Needs Docker with Compose v2.

```sh
mkdir cortex && cd cortex
curl -fsSLO https://github.com/slashtechno/cortex/releases/latest/download/compose.yml
docker compose up -d --wait
docker compose exec core cortex password show
```

Open `http://localhost:8791`, sign in with that password, and add a model: a local Ollama, Ollama Cloud, or any OpenAI-compatible server.

## Docs

- [Install](docs/install.md): a laptop, a home server or a VPS
- [Access](docs/access.md): local, LAN, your own domain, Tailscale
- [Update and roll back](docs/update.md)
- [Operations](docs/operations.md): backups, restore, health, diagnostics
- [Security](docs/security.md): trust boundaries and what approvals guarantee
- [Architecture](docs/architecture.md)
- [Development](docs/development.md)
- [Reference](docs/reference.md): environment, commands, limits, tools
- [Gotchas](docs/gotchas.md) and [the design plan](docs/plan.md)

