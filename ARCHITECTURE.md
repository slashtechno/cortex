# Cortex Architecture

## Overview

Cortex is a Claude Cowork-style autonomous agent. The user gives a goal through a web UI. The agent thinks (via an Ollama Cloud model), decides which tools to call, executes them, observes the results, and remembers what it learned. It can work autonomously in the background, schedule itself to wake up later, and run concurrent tasks — all streamed to the UI in real-time via SSE.

It ships with a deliberately small built-in toolset and grows the rest itself at runtime: when it needs a capability it doesn't have, it writes a skill, a human reviews and approves it on `/skills`, and it's usable immediately — no rebuild. See "Tool System" below.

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

The agent can delegate sub-tasks via the `background_task` tool. These run in isolated sessions in the background while the user continues chatting. The task ledger (`/tasks`) tracks **autonomous** runs only — `background_task`, scheduled runs, and heartbeat runs — not ordinary interactive chat messages, which the user already sees live in the conversation itself and would otherwise flood the ledger.

### Per-session model

The chat input's model picker pins a model to *that session only* (stored in the session's own metadata, `data/memory/sessions/<user>/_index.json`), never the global default in `config.toml`. `_process_message` resolves the model for a turn as: explicit override for this call → the session's pinned model → `config.toml`'s default. Changing Settings' global default model doesn't touch any session's own pin, and picking a model in one session never affects another.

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

Every callable — built-in or agent-authored — is the same `ToolSpec` dataclass
(`cortex/agent/tools.py`): `fn`, `name`, `summary`, `description`, `permission`
(`chat`/`cowork`/`full`), optional `guideline`. `_build_tool()` wraps a `ToolSpec`
into a LangChain `StructuredTool` the same way regardless of where it came from —
the agent's tool-calling loop can't tell a built-in from a skill, and doesn't need to.

**What actually differs is where the two live and how they get there** — that's the
entire distinction, nothing else:

| | Built-in tools | Skills |
|---|---|---|
| Defined in | `TOOLS` list in `cortex/agent/tools.py` (Python source) | One `.py` file per skill under `data/skills/active/` (flat files, mounted volume) |
| Who writes them | Us, at development time | The agent, at runtime |
| To add/change one | Edit source, `docker compose build` | `skill_propose` → human approves on `/skills` → live next turn, no rebuild |
| Trust model | Reviewed via normal code review / git history | Reviewed via the `/skills` approval gate (see below) — the security boundary for a system where the agent writes its own code |

Built-in tools:

| Tool | Modes | Description |
|---|---|---|
| `calculator` | All | Safe AST-based math evaluation |
| `web_search` | All | Web search via built-in search |
| `fetch_page` | All | Extract page content (Ollama server-side) |
| `workspace_list` / `workspace_read` | All | List/read workspace files |
| `background_task` | All | Delegate a sub-task to run in background |
| `schedule_create` / `schedule_list` / `schedule_remove` | All | Self-scheduling |
| `remember` | All | Save a durable fact about the user |
| `render_artifact` | All | Show an HTML/SVG/markdown/mermaid preview inline in chat |
| `skill_propose` / `skill_list` / `skill_read` | Cowork | Propose, list, and re-read self-authored skills |
| `vault_request` | Cowork | Ask the user to add a vault secret (the agent can never write one itself) |
| `http_request` | Cowork | Direct HTTP request from the container |
| `browser_open` / `browser_click` / `browser_type` / `browser_read` / `browser_screenshot` | Cowork | Supervised browser (see below) |
| `workspace_write` / `workspace_exec` | Full | Write files / run shell commands |

MCP tools (from connected servers) are available in all modes. Approved skills are
merged into the same list every turn (see "Self-Improvement" below) and show up on
`/tools` alongside built-ins, tagged with a `skill` badge.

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

Tools (built-in or skill) fetch secrets from the vault API at runtime via `_get_secret(name)`
(`cortex/agent/tools.py`). The agent never reads secrets from container environment variables,
and — since it can't write to the vault either — it asks for one via the `vault_request` tool
instead (see below).

### Adding a built-in tool

1. Write a plain function in `cortex/agent/tools.py` (sync or async, no decorator).
2. Add a `ToolSpec` entry to `TOOLS` with its `name`, `summary`, `description`, `permission`.
3. Rebuild: `docker compose build cortex && docker compose up -d cortex`.

### Self-Improvement — Skills

Cortex ships with a deliberately small built-in toolset; the rest is grown at runtime by the
agent itself (Pi-style: "ship almost nothing, let the agent extend itself"). This is the
mechanism, not a metaphor — `skill_propose` is a real tool the agent calls.

**Storage** (`cortex/skills/registry.py`), flat files on the mounted `data/` volume — never
`src/`, so a new skill is usable without a rebuild:

```
data/skills/
├── active/<name>.py     # approved, currently loaded — SKILL = ToolSpec(...) at module scope
├── active/<name>.json   # {sha256, version, permission, secrets_declared, approved_at/by}
├── pending/<id>.{py,json}   # awaiting review — new skill, or a revision (diff_against set)
├── rejected/<id>.{py,json} # rejected, with the human's reason
└── history/<name>/<ts>.py  # prior approved versions, kept on every re-approval
```

A skill file is structurally identical to a built-in tool definition — same `ToolSpec` import,
same shape — just stored as data instead of source:

```python
# data/skills/active/send_email_resend.py
from cortex.agent.tools import ToolSpec, _get_secret

async def _send_email(to: str, subject: str, html: str) -> str:
    key = await _get_secret("RESEND_API_KEY")
    ...

SKILL = ToolSpec(fn=_send_email, name="send_email_resend",
                  summary="Send an HTML email via Resend.", description="...", permission="cowork")
```

**Why review is a security boundary, not a UX nicety**: Cortex's whole secret model rests on
"the agent never sees secrets directly." A self-authored skill that fetches a secret and sends
it somewhere is the one path around that — so:

- The agent can only write to `pending/`. No code path lets a skill reach `active/` without a
  human approving it on `/skills`.
- On approval, the exact reviewed bytes are hashed (sha256) and pinned in the sidecar `.json`.
  Every load re-checks that hash — a hand-edited "approved" file is skipped and flagged, not
  silently trusted.
- Editing an existing skill is a brand-new proposal (diffed against the current active version
  on `/skills`), not an in-place edit — same review gate every time.
- **All** proposals go through review, not just ones that reference secrets: reliably detecting
  secret use via static analysis is fragile, so the pending review instead greps for
  `_get_secret(` calls not listed in the proposal's declared `secrets_declared` and flags the
  mismatch prominently — a review aid, not a gate by itself.
- Approved skills run in-process, same trust level as built-in tools — the human review step is
  what's relied on, not sandboxing.

**Loading**: `get_skill_specs(mode)` scans `active/`, verifies each file's hash, and
`importlib`-imports it, cached in-process until the next approval invalidates the cache. Called
from `AgentLoop._process_message()` right alongside `get_builtin_specs(mode)` — merged into one
tool list, so an approved skill is callable on the agent's very next turn.

**Asking for secrets**: the agent can't write to the vault, only ask. `vault_request(name,
reason)` queues a request (`data/vault_requests.json`); a banner on `/chat` (same polling
pattern as the domain-approval banner) links to Settings, and clears automatically once the
secret is set.

## Artifacts

`render_artifact(kind, content, title)` (`kind`: html/svg/markdown/mermaid) lets any tool or
skill show a preview inline in chat instead of describing it in text — e.g. a preview of an
HTML digest before emailing it. Renders as `cortex.web.components.artifact_card()`: a sandboxed
`<iframe sandbox="allow-scripts">` with no `allow-same-origin`, so the artifact gets an opaque
origin — it can't read Cortex's cookies or call back into Cortex's own API. It's a preview
surface, not a way around the vault/secret model. Mermaid renders as a fenced code block rather
than a real diagram, to avoid pulling a CDN script into the sandbox for what's meant to be a
minor preview.

The tool's return value to the LLM is a short `"ARTIFACT:<id> ..."` marker, not the full
content — the actual payload is handed off via an in-memory store
(`cortex/agent/artifacts.py`) so a large artifact doesn't blow up the conversation's token
count. The SSE handler in `AgentLoop._process_message` looks up any tool result starting with
that marker (not just `render_artifact` itself — `browser_screenshot` reuses the same
convention) and renders the artifact card in its place.

One SSE-specific gotcha this depends on: SSE payloads get flattened (`payload.replace("\n",
"")`) before going over the wire (see "SSE streaming" above), which would otherwise mash
multi-line HTML/CSS/JS in the artifact's `srcdoc` onto one line and break it. `artifact_card()`
encodes newlines as the `&#10;` HTML entity instead of a literal `\n` so they survive that step.

## Supervised Browser

`agent-browser` (npm CLI, `agent-browser.dev`) + a headless Chrome build, both installed at
image-build time in the `Dockerfile`. Chosen to ship in the kernel rather than be grown as a
skill: it's a **real-time, human-in-the-loop capability** — the human needs to *watch* (and
optionally take over) a live browser session, which needs a persistent process and a live UI
surface, not just an HTTP call a self-authored skill could make.

**Tools** (`cortex/browser/session.py` wraps the CLI): `browser_open`, `browser_click`,
`browser_type`, `browser_read`, `browser_screenshot`. Each shells out to `agent-browser
--session <cortex_session_id> <command> ...` — agent-browser runs its own background daemon
that keeps the actual browser process alive between CLI calls, so state (cookies, tabs, scroll
position) persists across tool calls within one chat session. The session id comes from a
`contextvars.ContextVar` set once per turn in `_process_message` (`get_current_session()` /
`set_current_session()`), not an LLM-fillable argument — the agent can't target another
session's browser.

Two things about the CLI only became apparent by running it for real (not guessable from
`--help` alone), both handled in `ensure_stream()`: agent-browser streams by default per
session, so calling `stream enable` when it's already on errors — the wrapper checks `stream
status` first; and the CLI's `--json` output nests everything under a `data` key, which the
wrapper unwraps so callers just get `{"port": ...}`.

**Live view**: the chat page has a browser panel (`web/templates/__init__.py`'s script block)
that opens a WebSocket to `/browser/ws?session=<id>`, a FastAPI route that proxies to
agent-browser's own stream WebSocket (bound to `127.0.0.1:<port>` inside the container — not
exposed by docker-compose, so this relays it through the one port Cortex already exposes rather
than opening a second one).

**Take control**: `cortex/browser/control.py` is a simple per-session lock. While a human holds
it (`/browser/take-control`), the agent's own `browser_*` tool calls are refused with a message
telling it to wait; clicks/keystrokes on the panel are forwarded to `/browser/input`, which
dispatches them into the same browser context via `mouse_click_at`/`keyboard_type`/`press_key`
— so the agent never drives a browser session unobserved, and never fights a human for control
of the same one.

**Security**: every user/LLM-supplied string that reaches the `agent-browser` subprocess (URL,
selector, key, session id) is checked against a leading-`-` flag-injection pattern and passed
after a `--` separator — a URL or selector starting with `-` could otherwise be read as a CLI
flag rather than a value. `/browser/ws` validates the WebSocket's `Origin` header against its
own `Host` before accepting, to prevent cross-site WebSocket hijacking (browsers don't apply
same-origin policy to WS handshakes the way they do to fetch/XHR).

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
│   ├── sessions/<user>/_index.json  # Session metadata: title, count, timestamps, pinned model
│   ├── sessions/<user>/*.events.jsonl  # Live tool-call event stream (polled during runs)
│   └── facts.json
├── skills/                          # Self-authored tools — see "Self-Improvement" above
│   ├── active/<name>.{py,json}
│   ├── pending/<id>.{py,json}
│   ├── rejected/<id>.{py,json}
│   └── history/<name>/<ts>.py
├── schedule.json                    # Scheduled jobs
├── tasks_ledger.json                # Autonomous-run history (background/scheduled/heartbeat only)
├── vault_requests.json              # Pending secret requests from vault_request
├── mode.json                        # Current access/egress mode
├── vault.json.enc                   # Encrypted secrets
└── HEARTBEAT.md                     # Heartbeat instructions (optional)
```

Sessions survive container restarts via the JSON checkpointer. The session index tracks titles
(auto-generated from first message), message counts, and each session's own pinned model (see
"Per-session model" above) — picking a model for one conversation never touches another
session's pin or the global default in `config.toml`.

There used to be a second, unrelated "skills" concept here (`memory.save_skill/get_skills`, a
JSON-blob-per-skill store under `data/memory/skills/<user>/`) predating the real skill engine —
never wired to any agent-facing tool or the system prompt, a dead stub. It's been removed:
`data/skills/` (above, under "Self-Improvement") is now the only "skills" concept in the
codebase.

## Web UI

GitHub Primer dark theme. Python f-strings, no Jinja2. HTMX for interactivity, SSE for streaming.

### Routes

| Path | Description |
|---|---|
| `/chat` | Sessions, mode toggle, per-session model picker, SSE streaming, browser panel |
| `/tasks` | Autonomous-run ledger (background/scheduled/heartbeat — not ordinary chat) |
| `/tools` | Everything currently callable: built-ins + active skills + MCP, with mode badges |
| `/skills` | Self-authored skills: active (with deactivate), pending review (approve/reject), rejected |
| `/memory` | Facts, sessions |
| `/schedule` | Scheduled tasks (UI-managed) |
| `/mcp` | MCP server management |
| `/settings` | Global default model, secrets vault, password |
| `/browser/ws`, `/browser/take-control`, `/browser/return-control`, `/browser/input` | Supervised browser panel plumbing (WebSocket proxy + control lock) |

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