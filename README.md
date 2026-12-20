# Cortex

A self-hosted agent for one person. Give it a task and it works in a sandboxed workspace: sorting your inbox, editing Notion, researching a question, or writing a small web app and leaving it running. It runs on a laptop that sleeps, a home server or a VPS.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/task-approval-dark.png">
  <img alt="A task in Strict mode waiting for approval of an edit to the app it built, with the diff shown" src="docs/images/task-approval-light.png">
</picture>

Every task runs in one of two modes. Strict asks before each command, file change and action outside Cortex, like the edit above. Auto lets routine work through on its own (file changes in the task's folder, read-only commands, tools that only read) and sends the rest past a reviewer model, which asks you about anything risky. Sending mail always asks. Auto saves taps; it is not a security boundary.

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

## More

- Ask for something "every weekday at 8" and the task suggests a schedule. Nothing runs until you press Start; each run is its own task, and anything that needs approval waits for you.
- Apps a task starts keep running until you stop them, each on its own address behind Cortex's sign-in.
- Mail is limited to the folders you choose. Notion and other MCP servers add their tools to your tasks.
- Model keys and connection tokens stay in Cortex; commands run in a separate container that holds only the workspace.
- A laptop sleeping mid-run is fine: approvals wait, runs resume after a restart, and a command cut off halfway is not repeated unless it is safe to.
- Use Ollama, Ollama Cloud or any OpenAI-compatible provider. Prompts and tools are kept small enough that small local models, on hardware without much memory, get real work done.

## Quick start

Needs Docker with Compose v2, about 2 GB of disk and 1 GB of memory.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up --build -d --wait
docker compose exec core cortex password show
```

Open `http://localhost:8791`, sign in with that password, and add a model. Auto mode needs a reviewer, chosen in Settings, Models ([which models work](docs/security.md#approvals)); without one, Auto asks about everything it would send for review.

## Limits

Cortex does not protect against someone with access to the host or Docker, a model provider reading what you send it, or a command you approved. Secrets a command prints end up in the task's log and the model's context. Backups are not encrypted. It is built for one person: there are no accounts or sharing.

## Docs

[Install](docs/install.md) covers laptops, home servers, reverse proxies, Tailscale and updates. [Operations](docs/operations.md) covers backups and the secrets key, [Security](docs/security.md) the trust boundaries and exactly what each mode asks about. Also: [architecture](docs/architecture.md), [reference](docs/reference.md), [development](docs/development.md).

## License

[MIT](LICENSE)
