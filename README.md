# Cortex

A self-hosted agent for one person. It triages an inbox, edits Notion, researches, and writes small apps that run until you stop them, with local models or hosted ones. It runs on a laptop that sleeps, a home server or a VPS.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/task-approval-dark.png">
  <img alt="A task in Strict mode waiting for approval of an edit to the app it built, with the diff shown" src="docs/images/task-approval-light.png">
</picture>

## What it does

- **Mail**: reads and files mail in the folders you allow. Sending always asks.
- **Notion and other MCP servers**: their tools join the task. Tools that only read run without asking, unless you set them to ask or deny.
- **Research**: searches the web, fetches pages, and drives a browser that runs in core.
- **Apps**: a task writes and runs a small app in its workspace; each port opens on a name of its own behind Cortex's sign-in.
- **Schedules**: work set for later or on a repeat. Each run is a task of its own, and Home shows what it found.
- **Local models**: runs on a local Ollama, small models included. The system prompt stays fixed, so the server reuses its cache across turns.

<table>
  <tr>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png"><img alt="Home: a task needs you, with one approval waiting" src="docs/images/home-light.png"></picture></td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/tasks-dark.png"><img alt="Tasks: an app a task started, running on its own address" src="docs/images/tasks-light.png"></picture></td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled-dark.png"><img alt="Scheduled: a schedule a task suggested, waiting for Start" src="docs/images/scheduled-light.png"></picture></td>
  </tr>
  <tr>
    <td>Home lists what needs you and what scheduled runs found.</td>
    <td>Apps run until you stop them, each on its own address.</td>
    <td>A schedule the agent suggests waits for Start.</td>
  </tr>
</table>

## Approvals, secrets and restarts

- **Approvals per task.** Strict asks before every command, file change, connection write, message to another task, change to an app and browser step that may change a site. Auto applies your rules first, then runs file changes in the task's folder, read-only commands and connection tools that only read; connection tools that send, publish or delete ask. Other commands and browser steps go to a reviewer model, and anything it flags or fails to answer asks. Auto is a filter, not a boundary.
- **Suggestions wait for you.** A schedule, note or skill the agent writes does nothing until you start or keep it. Unattended runs hold anything that would ask as one checklist on Home.
- **Keys stay in core.** Commands run in a separate box container that holds only the workspace. Model keys and connection tokens never reach it; a shell secret reaches a command only when the command names it, and each use is recorded.
- **The browser reaches only public addresses**, through a proxy in core.
- **Runs survive sleep and restarts.** Approvals wait in the database, and core takes over the runs it left. A tool call cut off halfway is marked "may have run" and is not repeated unless it is safe to; a model reply cut off by sleep ends as Failed, with Retry.

## Quick start

Needs Docker with Compose v2, about 2 GB of disk and 1 GB of memory.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up --build -d --wait
docker compose exec core cortex password show
```

Open `http://localhost:8791`, sign in with that password, and add a model: a local Ollama, Ollama Cloud, or any OpenAI-compatible server. For Auto mode, choose a reviewer in Settings, Models: an Ollama decision model ([Security](docs/security.md#approvals)). Without one, every call Auto would send for review asks.

## Limits

- Cortex does not defend against someone with shell access to the host or Docker, a model provider reading what is sent to it, or a command you approved.
- Nothing scrubs secrets from command output: a command that prints a secret puts it in the task's log and the model's context.
- Backups are not encrypted.
- It is built for one person; there are no accounts or sharing.

## Docs

- [Install](docs/install.md): a laptop, a home server, your own proxy, Tailscale, update and roll back
- [Operations](docs/operations.md): backups, restore, the secrets key, health
- [Security](docs/security.md): trust boundaries and what approvals guarantee
- [Architecture](docs/architecture.md)
- [Reference](docs/reference.md): environment, commands, limits, tools
- [Development](docs/development.md)

## License

[MIT](LICENSE)
