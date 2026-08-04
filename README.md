# Cortex

A full-stack autonomous agent — think, decide, execute, observe, remember.

Cortex is a Claude Cowork-style autonomous agent that runs in Docker. Give it a goal and it works autonomously in the background — searching the web, reading/writing files, running commands, scheduling itself to wake up later. You review the polished results. Built on LangChain v1 + LangGraph with JSON-file memory, MCP tool integration, SSE streaming, and a GitHub Primer dark HTMX UI.

Cortex ships with a deliberately small built-in toolset and **grows the rest of its own capabilities at runtime**: when it needs something it doesn't have (an email sender, a calendar reader, whatever the task calls for), it writes the tool itself as a "skill," you review and approve it on `/skills`, and it's usable immediately — no rebuild.

## Quick start

```bash
cp .env.example .env
# Edit .env: set OLLAMA_TOKEN, CORTEX_VAULT_PASSWORD, CORTEX_PASSWORD
docker compose up -d
```

Open **http://localhost:18789**

## Features

| Feature | Description |
|---|---|
| **Agent** | LangChain v1 `create_agent` + LangGraph. Native tool calling via Ollama Cloud models. |
| **SSE streaming** | Real-time tool calls, thinking indicator, and response chunks via HTMX SSE. |
| **Background tasks** | Agent delegates sub-tasks to run in background while you keep chatting. |
| **Self-scheduling** | Agent schedules itself to wake up later (one-shot, recurring, or cron). |
| **Heartbeat** | Optional periodic monitoring turns (configurable interval). |
| **Tasks page** | Review surface for all background/scheduled work the agent did. |
| **Concurrent chat** | Send messages while the agent runs — each run streams independently. |
| **Chat mode** | Read-only tools: web search, fetch, calculator, MCP. Proxy enforced. |
| **Cowork Ask** | All tools + proxy with per-session domain allowlist. |
| **Cowork Full** | All tools + direct internet. Container is sandbox. |
| **Model picker** | Model selector pinned per session (live list from Ollama Cloud /v1/models) — never changes the global default. |
| **Thinking control** | Customize reasoning effort (off/low/medium/high/max) per model. |
| **HTTP client** | `http_request` tool — real HTTPX requests from the container. |
| **Self-improvement** | The agent proposes new skills at runtime — a prompt, tools, or both, plus the secrets/config they need; you approve them on `/skills`, hash-pinned and usable immediately, no rebuild. |
| **Vault requests** | The agent can never write secrets, only ask for one — a banner links you to Settings. |
| **Artifacts** | Inline sandboxed HTML/SVG/markdown/mermaid previews in chat. |
| **Supervised browser** | Live browser panel the agent can drive; take control at any time. |
| **PWA** | Installable as a standalone app (desktop Chrome + iOS). |
| **Mobile** | Off-canvas sidebar drawer, responsive layout. |

## Architecture

- **Agent**: `cortex.agent` — LangChain `create_agent` with LangGraph checkpointer (JSON files).
- **Tools**: Self-describing `ToolSpec` registry — each tool exports its name, summary, description, permission tier, and optional system-prompt guideline at the definition site. No hardcoded tool-specific knowledge in the system prompt builder or discovery layer.
- **Skills**: Everything the agent grows for itself at runtime — a prompt (SKILL.md), tools (skill.py's `ToolSpec`s), or both, plus the secrets/config they declare. Stored as a directory per skill under `data/skills/` instead of source code — hot-loaded after human approval, no rebuild. See ARCHITECTURE.md for the full design (the review gate is a real security boundary, not just a UX nicety).
- **Memory**: JSON-file checkpointer (`JsonCheckpointer`) — one file per thread, no database.
- **UI**: HTMX + Primer CSS dark theme. Messages use a 2px color-coded left border + AGENT/YOU label (no card backgrounds, no avatars). Tool calls are terse log blocks (monospace, stacked label:value, inline duration).
- **Streaming**: SSE via `astream_events` (v2) — tool_start/tool_end events with htmx OOB replacement for one-card-per-tool.
- **Model**: Dynamic from Ollama Cloud /v1/models. Thinking effort configurable. Provider fixed to Ollama Cloud.
- **Secrets**: Vault API — fetched at call time, never from container env vars.
- **Kernel**: A second container (`cortex`/`kernel` are the same image, different command) holds the vault password and the only write access to approved skills — see ARCHITECTURE.md's "Trust boundary" section for why that's separate from the container the agent's shell tools run in.

## Tool permissions

Each tool — built-in or agent-authored skill — declares its permission tier in its `ToolSpec`:

| Tier | Available in |
|---|---|
| `chat` | All modes (chat, cowork-ask, cowork-full) |
| `cowork` | Cowork-ask + cowork-full |
| `full` | Cowork-full only |

The system prompt builder reads each tool's `summary` and `guideline` from its spec — no tool-specific knowledge is hardcoded anywhere else. This applies uniformly to skills too: once approved, a skill is indistinguishable from a built-in tool to the agent's tool-calling loop.

## Design system

The UI follows a GitHub Primer-inspired developer-tool aesthetic (see `PLAN.md`):
- Dark theme: `#0d1117` / `#010409` / `#161b22` / `#c9d1d9` / `#8b949e` / `#6e7681` / `#1f6feb` / `#238636`
- Messages: 2px left border + AGENT/YOU label, no card backgrounds, no avatars, no emojis in chrome
- Tool calls: terse log blocks (monospace, stacked label:value, inline duration)
- Max 6px radii, flat border-based separation, no gradients or heavy shadows
- Icons via Bootstrap Icons (pure CSS font, no JS)
