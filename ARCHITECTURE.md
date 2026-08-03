# Cortex Architecture

## Overview

Cortex is a Claude Cowork-style autonomous agent. The user gives a goal through a web UI. The agent thinks (via an Ollama Cloud model), decides which tools to call, executes them, observes the results, and remembers what it learned. It can work autonomously in the background, schedule itself to wake up later, and run concurrent tasks — all streamed to the UI in real-time via SSE.

## Containers

Two Docker containers, one internal network:

```
┌──────────────────────────────────────────────────────────┐
│                   internal network                        │
│                                                          │
│  ┌──────────────┐      ┌───────────────────────────┐  │
│  │   cortex     │◄────►│    egress-proxy          │  │
│  │  :18789      │      │    CONNECT tunnel (8102) │  │
│  │              │      │    Admin API + vault (8103)│  │
│  │  Web UI      │      └───────────────────────────┘  │
│  │  Agent       │                                      │
│  │  Scheduler   │                                      │
│  │  Heartbeat   │                                      │
│  │  Memory      │                                      │
│  └──────┬───────┘                                      │
│         │                                                │
│         │ HTTPS_PROXY: http://egress-proxy:8102         │
└─────────┼─────────────────────────────────────────────┘
          │
          └──► Internet (proxy forwards all traffic in full mode)
```

### Services

| Service | Image | Ports | Purpose |
|---|---|---|---|
| `cortex` | `python:3.14-slim` | 18789 | Agent + web UI + scheduler |
| `egress-proxy` | `node:24-alpine` | 8102, 8103 | CONNECT tunnel + vault API |

### Security model

**Secret isolation**: Secrets are stored in an encrypted vault (`vault.json.enc`). Tools fetch them from the egress proxy's vault API at call time. The agent (LLM) can never read secrets — not from container env vars, not from `/proc/self/environ`.

**Egress proxy** enforces domain allowlisting for Chat and Cowork Ask modes:

| Mode | Tool access | Network | Use case |
|---|---|---|---|
| 🔒 **Chat** | Read-only tools only | Allowlist proxy | Safe Q&A, research |
| 🌐 **Cowork Ask** | All tools | Proxy + user-approved domains | Collaborative work |
| 🤖 **Cowork Full** | All tools | Proxy passes all traffic through | Full automation |

## Agent (LangChain v1)

Built on `langchain.agents.create_agent` with LangGraph for the tool-calling loop:

```
User message
    │
    ▼
chat_send (POST /chat/send)
    │  Starts agent in background (asyncio.create_task)
    │  Returns SSE div immediately (non-blocking)
    ▼
agent._process_message()
    │  Creates ChatOpenAI model (DeepSeek V4, Ollama Cloud)
    │  Gathers tools: built-in @tool functions + MCP tools
    │  Calls create_agent(model, tools, system_prompt, checkpointer)
    ▼
agent.astream_events(version="v2")
    │  Streams events to an asyncio.Queue (SSE event bus)
    │  on_tool_start → tool_start event (loading card)
    │  on_tool_end   → tool_end event (result card)
    │  on_chat_model_stream → response_chunk events (live text)
    ▼
"done" event → SSE div replaced with formatted assistant message
    │
    ▼
touch_session() → updates session index message count
```

### SSE streaming

Each agent run gets a unique `stream_id` so concurrent runs on the same session get independent SSE streams. The UI connects via HTMX SSE extension:

```html
<div hx-ext="sse" sse-connect="/chat/stream?stream_id=xxx" sse-swap="done" hx-swap="outerHTML">
    <div sse-swap="tool_start" hx-swap="beforeend"></div>
    <div sse-swap="tool_end" hx-swap="beforeend"></div>
    <div class="thinking-indicator">Cortex is thinking...</div>
    <div sse-swap="response_chunk" hx-swap="beforeend"></div>
</div>
```

Tool calls render as a collapsible accordion (click to expand, only one open at a time).

### Background task execution

The agent can delegate sub-tasks via the `background_task` tool. These run in isolated sessions in the background while the user continues chatting. All runs (chat, background, scheduled, heartbeat) are tracked in the task ledger.

## Scheduler + Self-scheduling

The scheduler runs inside the cortex container and checks for due jobs every 30 seconds. Jobs persist to `schedule.json` and survive restarts.

### Schedule types

| Kind | Example | Description |
|---|---|---|
| `at` | `at="20m"` or `at="2026-01-01T09:00:00Z"` | One-shot (auto-deletes after running) |
| `every` | `interval="30m"` | Recurring interval |
| `cron` | `cron="0 9 * * 1"` | 5-field cron expression (advanced) |

Relative durations (`"20m"`) are converted to absolute timestamps at creation time.

### Agent-facing tools

| Tool | Description |
|---|---|
| `schedule_create` | Schedule the agent to wake up later |
| `schedule_list` | List all scheduled tasks |
| `schedule_remove` | Remove a scheduled task by ID |
| `background_task` | Delegate a sub-task to run in background immediately |

### Session retention

A sweeper runs every ~10 minutes and prunes sessions older than `sessions.retention_days` (default 30, `0` to disable).

## Heartbeat

Optional periodic agent turn (default every 30 min, disabled by default). Reads instructions from `/app/data/HEARTBEAT.md` if it exists. Runs in an isolated session so it doesn't pollute the main chat. Configure in `config.toml`:

```toml
[heartbeat]
enabled = true
interval_minutes = 30
```

## Tool System

### Built-in tools

| Tool | Modes | Description |
|---|---|---|
| `calculator` | All | Safe AST-based math evaluation |
| `web_search` | All | Web search via built-in search |
| `web_fetch` | All | Fetch page content |
| `workspace_list` | All | List workspace files |
| `workspace_read` | All | Read workspace files |
| `background_task` | All | Delegate a sub-task to run in background |
| `schedule_create` | All | Schedule the agent to wake up later |
| `schedule_list` | All | List scheduled tasks |
| `schedule_remove` | All | Remove a scheduled task |
| `workspace_write` | Cowork | Write files in workspace |
| `workspace_exec` | Cowork | Run shell commands in workspace |

MCP tools (from connected servers) are available in all modes.

### How tools get secrets

```
Tool calls egress-proxy:8103/vault?name=OLLAMA_TOKEN
                              │
                              ▼
                    Proxy reads vault.json.enc from shared volume
                    Decrypts with PBKDF2 (600k iter) + AES-256-GCM
                              │
                              ▼
                    Returns plaintext secret to caller
```

Tools fetch secrets from the vault API at runtime. The agent never reads secrets from container environment variables.

### Tool registration

Tools are `@tool`-decorated functions in `cortex/agent/tools.py`:

```python
@tool
def calculator(expression: str) -> str:
    """Evaluate a mathematical expression."""
    ...
```

## MCP System

Uses `langchain-mcp-adapters` `MultiServerMCPClient`. Server config from TOML registry. Secrets injected into headers at connection time.

**Default servers:**

| Server | URL | Tools |
|---|---|---|
| Exa | `https://mcp.exa.ai/mcp` | `web_search_exa`, `web_fetch_exa` |
| DeepWiki | `https://mcp.deepwiki.com/mcp` | `ask_question`, `read_wiki_contents`, `read_wiki_structure` |

## Memory System

LangGraph `JsonCheckpointer` (custom `BaseCheckpointSaver`) persists conversation history to JSON files:

```
data/
├── checkpoints/<session_id>.json   # LangGraph checkpoints (messages round-trip via JsonPlusSerializer)
├── memory/
│   ├── sessions/<user>/_index.json  # Session metadata (title, count, timestamps)
│   ├── sessions/<user>/*.events.jsonl  # Live tool-call event stream (polled during runs)
│   ├── facts.json
│   └── skills/<user>/
├── schedule.json                    # Scheduled jobs
├── tasks_ledger.json                # Background task history (newest 200)
├── mode.json                        # Current access/egress mode
├── vault.json.enc                   # Encrypted secrets
└── HEARTBEAT.md                     # Heartbeat instructions (optional)
```

Sessions survive container restarts via the JSON checkpointer. The session index tracks titles (auto-generated from first message) and message counts.

## Web UI

GitHub Primer dark theme. Python f-strings, no Jinja2. HTMX for interactivity, SSE for streaming.

### Routes

| Path | Description |
|---|---|
| `/chat` | Sessions, mode toggle, SSE streaming, concurrent messages |
| `/tasks` | Background + scheduled task ledger (review autonomous work) |
| `/tools` | Tool list with mode badges |
| `/memory` | Facts, sessions, skills |
| `/schedule` | Scheduled tasks (UI-managed) |
| `/mcp` | MCP server management |
| `/settings` | Model, secrets vault, password |

### Mode toggle

Three buttons: 🔒 Chat | 🌐 Cowork Ask | 🤖 Cowork Full. HTMX swaps the pill on click. Mode persists to `mode.json` and survives restarts.

## Egress Proxy API

```
http://egress-proxy:8103/
├── GET  /health              — proxy status + default allowlist
├── GET  /vault?name=XXX      — fetch decrypted secret
├── GET  /allowed?session=x   — domains allowed for session
├── GET  /pending?session=x   — pending domain requests for session
├── GET  /check?session=x&domain=y — is domain allowed?
├── POST /set-mode            — set session mode (chat/ask/full)
├── POST /add-domain          — agent requests domain approval
├── POST /approve-domain      — user approves pending domain
├── POST /deny-domain         — user denies pending domain
└── POST /remove-domain       — user removes domain from allowlist
```