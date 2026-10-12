# Roadmap

Open work only. Delete an item when it ships.

| Area | Items |
|---|---|
| Agents | Sub-agents, branches in the UI |
| Runtime | Stop latency, native Ollama provider, a second adapter |
| Safety | Continuation judge, `laya` as the decision model |
| Product | Project skills and instructions |

## Near term

- **Stop latency.** Measured at 19–43 ms against the real model, box and runtime; an earlier 4.5 s was not reproduced. The remaining suspect is the browser's six-connection limit on plain HTTP behind Caddy. Measure in the browser before changing anything.
- **Native Ollama provider.** Cortex uses pi-ai's OpenAI-compatible `/v1` path for `ollama-native` providers, which ignores `num_ctx` and drops reasoning controls other than the effort level. A pi-ai provider over Ollama's `/api` would restore both.
- **`laya` as the decision model.** It reads 512 tokens, so `[review].max_chars` must be about 1,500, and it needs Ollama 0.40 or later. `tev1` is the default and is the model with measured results.
- **Continuation judge.** An optional yes/no decision question that asks whether a text-only stop looks unfinished. Not built; a stop is final.

## Out of scope for now

- **Sub-agents and branches in the UI.** Pi Durable supports child conversations and `Conversation.fork`; nothing in Cortex uses them. Edit and retry rewind in place (see the runtime port); a branch picker would build on `fork`.
- **First-run flow.** Name, timezone and provider in three fields.
- **Project skills or instructions.** A project's shared folder can hold notes the agent reads; nothing is injected. Project memory notes are injected.
- **Rotatable secrets.** Rotate the vault password and `EXEC_TOKEN` from Settings.
- **Result webhooks** for scheduled jobs. Failures and blocked runs already notify (`[notifications]`).
- **A second runtime adapter** (plain Pi with a Cortex-owned log, or eve). The port and its contract suite make it a contained change; see [extending.md](./extending.md).
