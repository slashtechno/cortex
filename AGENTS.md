# Cortex — Agent Guide

This file is for AI agents working on the Cortex codebase. For user-facing docs, see [README.md](./README.md). For architecture, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## Quick reference

| What | Where |
|---|---|
| App entry | `src/cortex/main.py` — FastAPI app + lifespan (starts agent, scheduler, heartbeat) |
| Agent | `src/cortex/agent/__init__.py` — LangChain v1 `create_agent` + SSE event bus |
| Checkpointer | `src/cortex/agent/checkpointer.py` — `JsonCheckpointer` (LangGraph `BaseCheckpointSaver`, JSON files) |
| Built-in tools | `src/cortex/agent/tools.py` — `ToolSpec` registry (self-describing: name, summary, description, permission, guideline) |
| MCP integration | `src/cortex/agent/mcp.py` — `MultiServerMCPClient` from `langchain-mcp-adapters` |
| Message helpers | `src/cortex/agent/messages.py` — convert LangChain messages to UI dicts |
| Scheduler | `src/cortex/scheduler/__init__.py` — persistent scheduler + Heartbeat + task ledger |
| Memory | `src/cortex/memory/__init__.py` — session index, facts, skills, event stream |
| Mode state | `src/cortex/mode.py` — access/egress mode (persisted to JSON) |
| Web routes | `src/cortex/web/__init__.py` — FastAPI APIRouter (chat, tasks, tools, memory, schedule, mcp, settings) |
| Templates | `src/cortex/web/templates/__init__.py` — layout() function + CSS (Primer dark, left-border messages) |
| Components | `src/cortex/web/components.py` — message(), tool_call(), markdown rendering |
| Vault | `src/cortex/vault/__init__.py` — AES-256-GCM + PBKDF2 encrypted secrets |
| Egress proxy | `proxies/egress.mjs` — CONNECT tunnel + vault API |
| Docker | `Dockerfile` + `docker-compose.yml` |

## Key patterns

### Adding a built-in tool

1. Write a plain async/sync function in `src/cortex/agent/tools.py` (no `@tool` decorator).
2. Add a `ToolSpec` entry to the `TOOLS` list in the same file:
   ```python
   ToolSpec(
       fn=_my_tool, name="my_tool",
       summary="One-line description for the system prompt.",
       description="Full description shown to the LLM (supports Args: section).",
       permission="chat",  # "chat" | "cowork" | "full"
       guideline="Optional context-sensitive guideline for the system prompt.",
   )
   ```
3. The tool's `summary` appears in the system prompt tool list. The `description` is the LLM's tool schema. The `guideline` is added to the system prompt guidelines block when the tool is available.
4. Permission tiers: `chat` (all modes), `cowork` (cowork-ask + full), `full` (cowork-full only).
5. Rebuild: `docker compose build cortex && docker compose up -d cortex`

### ToolSpec architecture (Pi-style)

Each tool exports its own metadata at the definition site. The system prompt builder (`_build_system_prompt`) reads `spec.summary` and `spec.guideline` dynamically — no tool-specific knowledge is hardcoded anywhere else. The discovery layer (`get_builtin_specs`) filters by permission. LangChain `StructuredTool` objects are built from specs via `_build_tool()`.

### Secret isolation

Tools fetch secrets from the vault API at call time — never from container env vars:

```python
async def _get_secret(name: str) -> str | None:
    import httpx
    async with httpx.AsyncClient() as client:
        resp = await client.get("http://egress-proxy:8103/vault", params={"name": name})
        if resp.status_code == 200:
            return resp.json()["value"]
    return os.environ.get(name)  # dev fallback
```

The egress proxy decrypts `vault.json.enc` using `CORTEX_VAULT_PASSWORD` (PBKDF2 600k + AES-256-GCM).

### Three modes

| Mode | Tool access | Network |
|---|---|---|
| **Chat** | Read-only tools only | Proxy allowlist |
| **Cowork Ask** | All tools | Proxy + per-session domains |
| **Cowork Full** | All tools | Direct internet |

`set_mode(access, egress)` in `cortex/mode.py` sets both. Mode persists to `mode.json` and survives restarts.

### SSE streaming

Each agent run gets a unique `stream_id`. The agent pushes events to an `asyncio.Queue` (SSE event bus in `cortex/agent/__init__.py`). The `/chat/stream` SSE endpoint reads from the queue and sends events: `tool_start`, `tool_end`, `response_chunk`, `done`. The HTMX SSE extension swaps them into the DOM in real-time. Tool cards use htmx OOB replacement (one card per tool, replaced on completion with inline duration).

### Model picker

The model dropdown is populated from the live Ollama Cloud `/v1/models` endpoint (cached 60s). All 18 current models support tool calling. Per-message model override in the chat input row (persists as new default). Thinking effort (off/low/medium/high/max) is configurable per model; only applied for thinking-capable models (prefix allowlist). Provider is fixed to Ollama Cloud.

### Scheduler + background tasks

The scheduler (`cortex/scheduler/__init__.py`) supports:
- `at` (one-shot, auto-deletes after running)
- `every` (recurring interval)
- `cron` (5-field cron expression)

Agent-facing tools (`schedule_create`, `schedule_list`, `schedule_remove`, `background_task`) let the agent schedule itself. All runs are tracked in a task ledger (`tasks_ledger.json`).

### MCP servers

HTTP-only, via `langchain-mcp-adapters` `MultiServerMCPClient`. Configured in `src/cortex/mcp/defaults.toml`:

```toml
[server.my_server]
type = "http"
url = "https://mcp.example.com/mcp"
secrets = ["API_KEY"]  # fetched from vault at connection time
```

## Common tasks

```bash
# Rebuild and restart
docker compose build cortex && docker compose up -d cortex

# View logs
docker compose logs -f cortex

# Test vault API
docker exec cortex curl "http://egress-proxy:8103/vault?name=OLLAMA_TOKEN"

# Test scheduler
docker exec cortex python3 -c "from cortex.scheduler import get_tasks; print(get_tasks())"

# Check task ledger
docker exec cortex cat /app/data/tasks_ledger.json | python3 -m json.tool | head -20

# Check mode persistence
docker exec cortex cat /app/data/mode.json

# Login (get password from logs)
PWD=$(docker compose logs cortex 2>&1 | grep 'Generated admin password' | grep -oP '\w+$')
curl -s -c cookies.txt -X POST http://localhost:18789/login -d "password=$PWD"
```

## Gotchas

- **Vault API**: Tools AND the agent must call `http://egress-proxy:8103/vault?name=XXX` — not `os.environ`. The agent can't read secrets from env.
- **Cowork Full**: The proxy still routes all traffic in full mode — it just passes everything through. The container is the network boundary.
- **SSE data**: Must not contain raw newlines — flatten HTML with `.replace("\n", "")` before sending as SSE data.
- **Tool call accordion**: All tool calls are collapsed by default. Click header to expand. Only one open at a time (event-delegated click handler).
- **Concurrent runs**: Each run gets a unique `stream_id` so concurrent messages on the same session get independent SSE streams.
- **One-shot tasks**: Relative durations (`"20m"`) are converted to absolute timestamps at creation time in `add_task()`.
- **f-string braces**: `{{"mode":"chat"}}` in Python f-strings produces `{"mode":"chat"}` in HTML.
- **Rebuild needed**: Changing Python files requires `docker compose build cortex` to update the image.
- **Vault password**: Set in `.env` as `CORTEX_VAULT_PASSWORD`. Required at proxy startup.
- **mcp<2 pin**: `langchain-mcp-adapters 0.3.1` is incompatible with `mcp 2.0.0`. Pinned to `mcp>=1.6,<2`.
- **ToolSpec permission**: Each tool declares its own permission tier. `get_builtin_specs(mode)` filters by it. No hardcoded permission map.
- **System prompt**: Built dynamically from ToolSpecs (summary + guideline). No tool-specific knowledge hardcoded in the builder.
- **http_request vs fetch_page**: `fetch_page` scrapes a page via Ollama Cloud (server-side). `http_request` makes a real HTTP request from the container (any method, headers, body). Both are distinct tools with different descriptions.
