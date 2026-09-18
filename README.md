# Cortex

A personal, single-user autonomous agent. Give it a goal and it works in the background — searching the web, reading/writing files, running commands, scheduling itself to wake up later — you review the results.

TypeScript + Bun end to end: Hono API, React Router SPA frontend, SQLite (event-sourced) storage, and the Vercel AI SDK for model calls. Runs as three containers/processes split along a trust boundary — `app` (holds secrets, never runs agent-authored shell), `exec` (root, full internet, zero secrets), and `web` (Caddy — serves the built frontend and reverse-proxies `/api/*` to `app`, so the browser only ever talks to one origin) — see [ARCHITECTURE.md](./ARCHITECTURE.md) for why.

This is a from-scratch rewrite of an earlier Python/FastAPI/LangGraph version of Cortex. That version has been decommissioned — this is the only stack now.

## Run

```bash
docker compose up -d
```

No `.env` required — `CORTEX_VAULT_PASSWORD` and `EXEC_TOKEN` are generated on first boot and persisted under `data/`. Copy `.env.example` to `.env` first only if you want to set either explicitly (e.g. for a scripted deploy) or configure an optional setting like `CORTEX_PUBLIC_URL`.

Open http://localhost:8791 and log in with the generated password (`docker compose logs app 2>&1 | grep "generated one"`; changeable later from Settings). Then add your provider's API key under **Vault**, under the key name that provider's Settings entry specifies (the default Ollama Cloud provider uses `LLM_API_KEY`) — the agent reads it from there at call time, not from `.env`. Ollama Cloud isn't special-cased; any OpenAI-compatible endpoint works the same way, each with its own key name (see **Settings** → Providers).

## Trust model

Every tool call falls into one of three tiers — not a per-session setting, a property of the call itself:

| Tier | Covers | Gating |
|---|---|---|
| Sandboxed | Effects that stay inside the session's own disposable sandbox — filesystem, shell, package installs | None — always runs |
| Vault-gated | A skill reading a stored secret (API key, credential) | Approved once, when the skill itself is approved — not per call |
| Egress | Crosses the sandbox's network boundary with a real-world effect — a message sent, a purchase, an account change | Classified on that call's destination and payload before it runs |

A CAPTCHA, 2FA prompt, or login wall always pauses for you regardless of tier — those need a human to complete directly.

## Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — containers, event log, agent loop, permissions, skill system
- [EXTENDING.md](./EXTENDING.md) — writing skills
- [AGENTS.md](./AGENTS.md) — coding patterns and gotchas for working on Cortex itself
- [OPERATIONS.md](./OPERATIONS.md) — configuration, updating, backup/restore
