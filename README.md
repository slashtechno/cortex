# Cortex

Cortex is a self-hosted agent for one person. It can sort an inbox, edit Notion pages, research a question, use the sites you are signed in to through your own browser, and write a small web app and leave it running. It runs in Docker on a laptop or a server, and commands run in a container that holds only the workspace.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/task-approval-dark.png">
  <img alt="A task in Strict mode waiting for approval of an edit to the app it built, with the diff shown" src="docs/images/task-approval-light.png">
</picture>

Each task is in Strict or Auto mode. Strict asks before every command and every change, like the edit above. Auto decides on its own and asks you when one of your rules or a reviewer model flags a call. Sending mail asks in both modes. The reviewer is a model and can be wrong, so use Strict where a wrong call would matter. [Security](docs/security.md#approvals) has the exact rules.

<table>
  <tr>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png"><img alt="Home: a task needs you, with one approval waiting" src="docs/images/home-light.png"></picture></td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/tasks-dark.png"><img alt="Tasks: an app a task started, running on its own address" src="docs/images/tasks-light.png"></picture></td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled-dark.png"><img alt="Scheduled: a schedule a task suggested, waiting for Start" src="docs/images/scheduled-light.png"></picture></td>
  </tr>
  <tr>
    <td>Home lists what is waiting for you and what scheduled runs found.</td>
    <td>An app keeps running on its own address until you stop it.</td>
    <td>A schedule a task suggests does not run until you press Start.</td>
  </tr>
</table>

## In your own browser

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/your-browser-dark.png">
  <img alt="A task in the user's own browser, asking before it presses Renew on their library's site" src="docs/images/your-browser-light.png">
</picture>

A task can work in your own Chrome, Edge or other Chromium browser, where you are already signed in. You connect it with an extension and pick it for a task by name.

- You allow one site at a time, in the extension. The list is kept in your browser, and Cortex cannot add to it.
- Tasks work only in the tabs of the Cortex tab group. Drag a tab in to share it, or out to take it back.
- Tasks without it use Cortex's own browser, which has none of your sign-ins.

[Your own browser](docs/operations.md#your-own-browser) has the setup, and [Security](docs/security.md#your-own-browser) says what a task can do on a site you allow.

## Other things it does

- A schedule runs work later or on a repeat. Each run is a task of its own that you can open and reply to.
- An app a task starts gets its own address, which opens only in a browser signed in to Cortex.
- A mail connection reads only the folders and addresses you choose.
- Notion and other MCP servers add their tools to your tasks.
- Model keys and connection tokens stay in the core container and never reach the one that runs commands.
- Approvals are stored in the database, so they are still waiting after a restart or a night with the laptop closed. A command that was cut off halfway is marked as possibly run and is not run again unless it is safe to repeat.
- Models come from Ollama, Ollama Cloud or any OpenAI-compatible server. The system prompt is short and stays the same through a task, which helps small local models on modest hardware.

## Quick start

Needs Docker with Compose v2, about 2 GB of disk and 1 GB of memory.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up --build -d --wait
docker compose exec core cortex password show
```

Open `http://localhost:8791`, sign in with that password, and add a model. Auto mode also needs a reviewer model, chosen in Settings, Models. Until one is set, Auto asks about every call it would have sent for review. [Security](docs/security.md#approvals) says which models can be reviewers.

## Docs

- [Install](docs/install.md) for laptops, home servers, reverse proxies, Tailscale and updates
- [Operations](docs/operations.md) for backups, restore and the secrets key
- [Security](docs/security.md) for the trust boundaries and what each mode asks about
- [Architecture](docs/architecture.md), [reference](docs/reference.md) and [development](docs/development.md)

## License

[MIT](LICENSE)
