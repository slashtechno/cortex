# Cortex

A full-stack autonomous agent. Give it a goal and it works autonomously in the background — searching the web, reading/writing files, running commands, scheduling itself to wake up later. You review the results.

Built on LangChain v1 + LangGraph, JSON-file memory, MCP tool integration, SSE streaming, and a GitHub Primer dark HTMX UI. Runs as three containers (`cortex`, `kernel`, `sandbox`) split along a trust boundary — see [ARCHITECTURE.md](./ARCHITECTURE.md) for why.

## Run

```bash
cp .env.example .env
# set CORTEX_VAULT_PASSWORD in .env — the only required var
docker compose up -d
```

Open http://localhost:18789, log in with the admin password (`docker compose logs cortex 2>&1 | grep "admin password"` — a random one is generated on first boot), then add your Ollama Cloud token under **Settings → Vault** as `OLLAMA_TOKEN`. The agent reads it from the vault at call time, not from `.env`. Change the admin password anytime from **Settings → Password** — see [OPERATIONS.md](./OPERATIONS.md#environment-variables-env) if you need to force a specific password via `.env` instead.

`scripts/bootstrap.sh` does the above in one step.

## Tiers

The pill in the chat header switches a session between three tiers:

| Tier | Tools | Network |
|---|---|---|
| Basic | read-only | proxy allowlist |
| Ask | all, gated — new domains and ungated tools need one-time approval | proxy + approved domains |
| Dangerous | all, unrestricted | direct internet |

## Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — containers, trust boundary, agent loop, skill system
- [EXTENDING.md](./EXTENDING.md) — writing skills
- [AGENTS.md](./AGENTS.md) — coding patterns and gotchas for working on Cortex itself
- [OPERATIONS.md](./OPERATIONS.md) — configuration, updating, backup/restore
