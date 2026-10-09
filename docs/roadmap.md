# Roadmap

Open work only. Delete an item when it ships.

| Area | Items |
|---|---|
| Agents | Sub-agents, forks in the UI |
| Runtime | Stop latency, native Ollama provider, a second adapter |
| Safety | Continuation judge, `laya` as the decision model |
| Product | Home page, project memory and skills, git-backed memory, hosted mini-apps |

## Near term

- **Stop latency.** On the real stack, Stop took about 4.5 s with a running command; the scripted-model contract test settles in about 20 ms. Find what the abort waits for (`abort()` resolves when the conversation is idle) and bring it under 1 s. If it is the provider request, wrap the provider's fetch with the abort signal; the box already kills the command when the client disconnects.
- **Native Ollama provider.** Cortex uses pi-ai's OpenAI-compatible `/v1` path for `ollama-native` providers, which ignores `num_ctx` and drops reasoning controls other than the effort level. A pi-ai provider over Ollama's `/api` would restore both.
- **`laya` as the decision model.** It reads 512 tokens, so `[review].max_chars` must be about 1,500, and it needs Ollama 0.40 or later. `tev1` is the default and is the model with measured results.
- **Continuation judge.** An optional yes/no decision question that asks whether a text-only stop looks unfinished. Not built; a stop is final.

## Out of scope for now

- **Sub-agents and forks in the UI.** Pi Durable supports child conversations; nothing in Cortex uses them.
- **Home page.** A "needs you" list across chats, a "while you were away" list, Web Push (the PWA has a precache-only service worker).
- **First-run flow.** Name, timezone and provider in three fields.
- **Project memory, skills or instructions.** A project's shared folder can hold notes the agent reads; nothing is injected.
- **Git-backed memory.** Memory is files in the workspace; each edit as a commit would add history and review.
- **Hosted mini-apps.** Serve a small app the agent built from the box behind the web service.
- **Rotatable secrets.** Rotate the vault password and `EXEC_TOKEN` from Settings.
- **Result webhooks** for scheduled jobs. Failures and blocked runs already notify (`[notifications]`).
- **A second runtime adapter** (plain Pi with a Cortex-owned log, or eve). The port and its contract suite make it a contained change; see [extending.md](./extending.md).
