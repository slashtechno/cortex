# Cortex

A personal, single-user autonomous agent. Give it a goal and it works in the background — searching the web, reading/writing files, running commands, scheduling itself to wake up later — you review the results.

TypeScript + Bun end to end: Hono API, React Router SPA frontend, SQLite (event-sourced) storage, and the Vercel AI SDK for model calls. Runs as three containers/processes split along a trust boundary — `app` (holds secrets, never runs agent-authored shell), `exec` (root, full internet, zero secrets), and `web` (Caddy — serves the built frontend and reverse-proxies `/api/*` to `app`, so the browser only ever talks to one origin) — see [ARCHITECTURE.md](./ARCHITECTURE.md) for why.

This is a from-scratch rewrite of an earlier Python/FastAPI/LangGraph version of Cortex. That version has been decommissioned — this is the only stack now.

## Run

```bash
cp .env.example .env
# set CORTEX_VAULT_PASSWORD and EXEC_TOKEN in .env — both required
docker compose up -d
```

Open http://localhost:8791 and log in with the generated password (`docker compose logs app 2>&1 | grep "generated one"`; changeable later from Settings). Then add your provider's API key under **Vault**, under the key name that provider's Settings entry specifies (the default Ollama Cloud provider uses `LLM_API_KEY`) — the agent reads it from there at call time, not from `.env`. Ollama Cloud isn't special-cased; any OpenAI-compatible endpoint works the same way, each with its own key name (see **Settings** → Providers).

## Modes

Each chat session has its own mode, changeable from Settings:

| Mode | Tools | Approvals |
|---|---|---|
| Basic | safe (`capability: null`) only | none — unsafe tools aren't even exposed |
| Ask | all, gated — a capability needs one-time approval per session before its tools run | banner pauses the run until you decide |
| Dangerous | all, unrestricted | a risk classifier still pauses genuinely irreversible actions (money, real messages, account security, exfiltration) |

## Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — containers, event log, agent loop, permissions, skill system
- [EXTENDING.md](./EXTENDING.md) — writing skills
- [AGENTS.md](./AGENTS.md) — coding patterns and gotchas for working on Cortex itself
- [OPERATIONS.md](./OPERATIONS.md) — configuration, updating, backup/restore
