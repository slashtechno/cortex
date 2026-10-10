# Roadmap

Open work only. Delete an item when it ships.

| Area | Items |
|---|---|
| Agents | Sub-agents, forks in the UI |
| Runtime | Stop latency, native Ollama provider, a second adapter |
| Safety | Continuation judge, `laya` as the decision model |
| Product | Project memory and skills, git-backed memory |

## Near term

- **Stop latency.** An earlier measurement showed Stop taking about 4.5 s. Against the real model, box and runtime, `abort()` returns in 19–37 ms and the chat settles in 25–43 ms (before the first token, with a running command, and mid-stream); the box ends a command about 200 ms after the client disconnects. Not reproduced since. The remaining suspect is the browser: HTTP/1.1 allows six connections per host, and the chat stream, the status socket and the Stop request share them behind Caddy on plain HTTP. Measure in the browser before changing anything.
- **Native Ollama provider.** Cortex uses pi-ai's OpenAI-compatible `/v1` path for `ollama-native` providers, which ignores `num_ctx` and drops reasoning controls other than the effort level. A pi-ai provider over Ollama's `/api` would restore both.
- **`laya` as the decision model.** It reads 512 tokens, so `[review].max_chars` must be about 1,500, and it needs Ollama 0.40 or later. `tev1` is the default and is the model with measured results.
- **Continuation judge.** An optional yes/no decision question that asks whether a text-only stop looks unfinished. Not built; a stop is final.

## Out of scope for now

- **Sub-agents and forks in the UI.** Pi Durable supports child conversations; nothing in Cortex uses them.
- **First-run flow.** Name, timezone and provider in three fields.
- **Project memory, skills or instructions.** A project's shared folder can hold notes the agent reads; nothing is injected.
- **Git-backed memory.** Memory is files in the workspace; each edit as a commit would add history and review.
- **Rotatable secrets.** Rotate the vault password and `EXEC_TOKEN` from Settings.
- **Result webhooks** for scheduled jobs. Failures and blocked runs already notify (`[notifications]`).
- **A second runtime adapter** (plain Pi with a Cortex-owned log, or eve). The port and its contract suite make it a contained change; see [extending.md](./extending.md).
