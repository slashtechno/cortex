# Cortex

Cortex is a self-hosted agent for one person. It can sort an inbox, edit Notion pages, research a question, use the sites you are signed in to through your own browser, and write a small web app and leave it running. It runs in Docker on a laptop or a server, and commands run in a container that holds only the workspace.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/task-approval-dark.png">
  <img alt="A task in Strict mode waiting for approval of an edit to the app it built, with the diff shown" src="docs/images/task-approval-light.png">
</picture>

Each task is in Strict or Auto mode. Strict asks before every command and every change, like the edit above. Auto runs routine work and asks about the rest, partly on the judgment of a reviewer model, which can be wrong. Use Strict where a wrong call would matter. Sending mail asks in both, unless you allow it for Auto. [What asks in each mode](docs/security.md#approvals) is one table.

<table>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/your-browser-dark.png"><img alt="A clinic's booking page in the user's own browser, with Cortex's cursor on the time it has just chosen, and in another window the task that asked for it" src="docs/images/your-browser-light.png"></picture></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png"><img alt="Home: a task needs you, with one approval waiting" src="docs/images/home-light.png"></picture></td>
  </tr>
  <tr>
    <td>A task can work in your own Chrome or Edge, on the sites you allow. A border and a cursor show what it does there.</td>
    <td>Home lists what is waiting for you and the results you have not read.</td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/tasks-dark.png"><img alt="Tasks: an app a task started, running on its own address" src="docs/images/tasks-light.png"></picture></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled-dark.png"><img alt="Scheduled: a schedule a task suggested, waiting for Start" src="docs/images/scheduled-light.png"></picture></td>
  </tr>
  <tr>
    <td>An app keeps running on its own address until you stop it.</td>
    <td>A schedule a task suggests does not run until you press Start.</td>
  </tr>
</table>

## Other things it does

- A schedule runs work later or on a repeat. It continues the task you set it in, or starts a new one each time, such as for a morning summary.
- An app's address opens only in a browser signed in to Cortex.
- [Your own browser](docs/operations.md#your-own-browser) connects with an extension. You choose which tasks use it and allow each site.
- A mail connection reads only the folders and addresses you choose.
- Notion and other MCP servers add their tools to your tasks. Connections and environment variables can be limited to some projects.
- Model keys and connection tokens stay in the core container and never reach the one that runs commands.
- Approvals still wait for you after a restart or a night with the laptop closed. A command that was cut off is marked as possibly run, and runs again only if that is safe.
- Models come from Ollama, Ollama Cloud or any OpenAI-compatible server. The system prompt is short and stays the same through a task, which helps small local models on modest hardware.

## Quick start

Needs Docker with Compose v2, about 2.5 GB of disk and 1 GB of memory.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up --build -d --wait
docker compose exec core cortex password show
```

Open `http://localhost:8791`, sign in with that password, and add a model. Auto mode also needs a reviewer model, chosen in Settings, Models. Until one is set, Auto asks about every call it would have sent for review. [Security](docs/security.md#approvals) says which models can be reviewers.

## Docs

- [Install](docs/install.md) for laptops, home servers, reverse proxies, Tailscale and updates
- [Operations](docs/operations.md) for your own browser, connections, environment variables, backups and lost passwords
- [Security](docs/security.md) for the trust boundaries and what each mode asks about
- [Reference](docs/reference.md) for every setting in `.env`, command, limit and tool
- [Development](docs/development.md), [architecture](docs/architecture.md), [gotchas](docs/gotchas.md) and the [roadmap](ROADMAP.md) for working on Cortex

## License

[MIT](LICENSE)
