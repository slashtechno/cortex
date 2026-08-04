# Cortex Architecture

## Overview

Cortex is a Claude Cowork-style autonomous agent. The user gives a goal through a web UI. The agent thinks (via an Ollama Cloud model), decides which tools to call, executes them, observes the results, and remembers what it learned. It can work autonomously in the background, schedule itself to wake up later, and run concurrent tasks — all streamed to the UI in real-time via SSE.

It ships with a deliberately small built-in toolset and grows the rest itself at runtime: when it needs a capability it doesn't have, it writes a skill, a human reviews and approves it on `/skills`, and it's usable immediately — no rebuild. See "Self-Improvement" below.

## Containers

Two Docker containers, built from the *same* image (different `command:`), one internal network:

```
┌─────────────────────────────────────────────────────────────────┐
│                      internal network                            │
│                                                                  │
│   ┌──────────────┐            ┌────────────────────────────┐   │
│   │    cortex   │◄───────────►│          kernel            │   │
│   │   :18789    │            │  CONNECT tunnel :8102       │   │
│   │             │            │  Admin/vault/skills :8103   │   │
│   │  Web UI     │            └───────────┬────────────────┘   │
│   │  Agent      │                        │                     │
│   │  Scheduler  │         writes only:   │                     │
│   │  Heartbeat  │         active/, vault.json.enc              │
│   │  Memory     │                        ▼                     │
│   │             │            ┌────────────────────────────┐   │
│   │workspace_exec◄──ro───────│ cortex_skills_active vol   │   │
│   │  = full shell│           │   (data/skills/active/)   │   │
│   └──────┬──────┘            └────────────────────────────┘   │
│          │                                                       │
│          └── HTTPS_PROXY: http://kernel:8102                     │
└──────────┼──────────────────────────────────────────────────────┘
           └──► Internet (kernel forwards all traffic in full mode)
```

### Services

| Service | Image | Command | Ports | Purpose |
|---|---|---|---|---|
| `cortex` | same as build | `uvicorn cortex.main:app` | 18789 | Agent + web UI + scheduler |
| `kernel` | same image | `python -m cortex.kernel_service` | 8102, 8103 | CONNECT tunnel + vault + skill-approval trust root |

## Trust boundary: cortex vs kernel

`workspace_exec` gives the agent a real shell in the `cortex` container. Anything that must stay outside the agent's control cannot live in the `cortex` container — not an env var, not a path `cortex` can write, not behind an HTTP route `cortex` can reach. `kernel` exists to hold those things.

- **Vault password + decrypt logic** live only in `kernel`. `cortex` has no `CORTEX_VAULT_PASSWORD` and no local decrypt path — the Settings UI's vault routes and `_get_secret()` are thin HTTP clients.
- **`data/skills/active/` write authority** lives only in `kernel`. It's a separate Docker volume (`cortex_skills_active`), mounted read-write in `kernel` and **read-only in `cortex`** — a Docker-level mount restriction, not an application check. `/skills` approve/reject/deactivate call kernel's admin API.
- **Vault reads are authorized per caller.** Kernel's tool-facing `GET /vault?name=&skill=|mcp=|builtin=` only returns a secret if the named caller's own declared secrets include that name. No caller identity → denied.
- **Kernel's admin routes** require a Bearer token that `cortex`'s FastAPI process generates in memory at import time and registers with kernel exactly once, before serving. The token is never written to an env var or disk — a `workspace_exec` subprocess cannot read or forge it.
- **`auth.json`'s JWT signing secret is generated fresh in process memory** and never persisted — sessions don't survive a restart.

> **Do not add `cap_add: [SYS_PTRACE]` or `privileged: true`** to the `cortex` service. Reading another process's memory needs `CAP_SYS_PTRACE`, which Docker containers don't have by default. That assumption is load-bearing.

## Egress + mode gating

`kernel`'s CONNECT proxy enforces domain allowlisting:

| Mode | Network |
|---|---|
| **Chat** | Proxy allowlist only |
| **Cowork Ask** | Proxy + per-session user-approved domains |
| **Cowork Full** | Direct internet (proxy passes everything through) |

## Agent

Built on `langchain.agents.create_agent` with LangGraph for the tool-calling loop:

```
User message
    │
    ▼
POST /chat/send
    │  Starts agent in background (asyncio.create_task), returns SSE div immediately
    ▼
agent._process_message()
    │  Creates ChatOpenAI model (Ollama Cloud)
    │  Gathers tools: built-in + MCP + active skills
    │  Builds system prompt from ToolSpecs + skill guidance
    ▼
agent.astream_events(version="v2")
    │  Pushes events to asyncio.Queue (SSE event bus)
    │  tool_start → loading card
    │  tool_end   → result card
    │  chat_model_stream → live text chunks
    ▼
"done" → SSE div replaced with formatted assistant message
```

### SSE streaming

Each run gets a unique `stream_id` so concurrent runs on the same session get independent streams. Events: `tool_start`, `tool_end`, `response_chunk`, `done`.

Tool calls render as a collapsible accordion (click to expand, only one open at a time).

## Scheduler

Runs inside cortex. Checks for due jobs every 30 seconds. Jobs persist to `schedule.json`.

| Kind | Example | Description |
|---|---|---|
| `at` | `"20m"` or `"2026-01-01T09:00:00Z"` | One-shot (auto-deletes after running) |
| `every` | `interval="30m"` | Recurring interval |
| `cron` | `cron="0 9 * * 1"` | 5-field cron expression |

A sweeper prunes sessions older than `sessions.retention_days` (default 30 days) every ~10 minutes.

### Task ledger

Only **autonomous** runs go here — `background_task`, scheduled runs, heartbeat. Ordinary interactive chat messages do NOT, so `/tasks` doesn't fill up with routine work you can already see in the conversation.

## Heartbeat

Optional periodic agent turn (default every 30 min, disabled by default). Reads instructions from `HEARTBEAT.md` in the data volume if it exists. Runs in an isolated session so it doesn't pollute the main chat.

## Tool System

Built-in tools and skill tools both use the same `ToolSpec` dataclass:

```python
ToolSpec(
    fn=_my_tool,
    name="my_tool",
    summary="One-line description for the system prompt.",
    description="Full description shown to the model. Args: arg (type): description",
    permission="chat",   # "chat" | "cowork" | "full"
    guideline=None,      # optional extra instructions in the system prompt
)
```

LangChain `StructuredTool` objects are built from specs via `_build_tool()`. The agent's tool-calling loop can't tell a built-in from a skill's exported tool.

### How tools get secrets

```
Tool calls kernel:8103/vault?name=API_KEY&skill=my_skill
    │
    ▼
kernel checks my_skill's manifest: requires.secrets must include API_KEY → 403 if not
    │
    ▼
kernel reads vault.json.enc, decrypts (PBKDF2 + AES-256-GCM)
    │
    ▼
Returns plaintext secret to caller
```

Tools (built-in or skill) fetch secrets via `_get_secret(name)`, which passes along the currently-executing skill's name so kernel can authorize per-caller. No caller identity → denied. No environment-variable fallback anywhere in this chain.

## Self-Improvement — Skills

A **skill** is the single unit for everything the agent grows for itself at runtime. It can export:

- **Guidance** — text in `SKILL.md`, injected into the system prompt
- **Tools** — `TOOLS = [ToolSpec(...), ...]` in `skill.py`
- **Secrets** — declared in `REQUIRES = {"secrets": [...]}`
- **Config** — declared in `REQUIRES["config"]` or `config:` in SKILL.md frontmatter

Storage is a directory per skill on the data volume — new skills are usable without a rebuild:

```
data/skills/
├── active/<name>/           # SEPARATE volume — kernel rw, cortex READ-ONLY
│   ├── SKILL.md              # optional guidance text
│   ├── skill.py              # optional TOOLS = [...]
│   └── manifest.json          # hash of every file, requires, approved metadata
├── config/<name>.json        # config VALUES — cortex-writable (outside active/)
├── pending/<id>/             # awaiting review — cortex-writable
├── rejected/<id>/            # rejected — cortex-writable, inert
└── history/<name>/<ts>/      # snapshot before an edit — kernel-written
```

### Why review is a security boundary

A self-authored skill that fetches a secret and sends it somewhere — or a prompt that talks the agent into doing so — is the path around Cortex's "agent never sees secrets" model. The review gate blocks that path:

- `active/` is a separate Docker volume the `cortex` container mounts read-only. Approve calls kernel's admin API. Kernel is the only process with a writable mount.
- On approval, **every file** the skill contains is hashed (not just the entry point). Every load re-verifies each hash AND that the on-disk file set exactly matches what was reviewed.
- Config *values* live outside `active/`, deliberately not hashed — setting one doesn't require re-review.
- Editing an existing skill is a brand-new proposal (diffed against the current active version on `/skills`), not an in-place edit.
- `get_skill_specs(mode)` and `get_skill_guidance(mode)` are called every turn alongside `get_builtin_specs(mode)` and merged into the system prompt / tool list.

## Artifacts

`render_artifact(kind, content, title)` shows HTML/SVG/markdown/mermaid previews inline in chat. The tool's return value is a short `"ARTIFACT:<id> ..."` marker — the actual payload is stored in `cortex.agent.artifacts`. The SSE handler looks up any tool result with that prefix and renders an `artifact_card()`. Artifacts use `<iframe sandbox="allow-scripts">` with no `allow-same-origin`, so they can't read Cortex's cookies or call back into Cortex.

## Supervised Browser

Uses the `agent-browser` CLI (`agent-browser.dev`). The agent drives a headless Chrome; the human can take control at any time via the browser panel.

- **Tools**: `browser_open`, `browser_click`, `browser_type`, `browser_read`, `browser_screenshot`
- **Session id** comes from a `contextvars.ContextVar` set once per turn — not an LLM-fillable argument
- **Take control**: per-session lock in `cortex/browser/control.py`. While held, agent's `browser_*` calls are refused; human's clicks/keystrokes on the panel are forwarded to the same browser context.

## Memory

LangGraph `JsonCheckpointer` persists conversation history to JSON files:

```
data/
├── checkpoints/<session_id>.json   # LangGraph state
├── memory/
│   ├── sessions/<user>/_index.json  # titles, counts, pinned model
│   └── sessions/<user>/*.events.jsonl  # live event stream
├── skills/                          # self-authored skills (see above)
├── vault.json.enc                   # encrypted secrets
├── schedule.json                    # scheduled jobs
├── tasks_ledger.json                # autonomous-run history
└── HEARTBEAT.md                    # heartbeat instructions (optional)
```

Sessions survive restarts. The session index tracks each session's own pinned model — picking a model in one conversation never affects another.

## Kernel API

`cortex.kernel_service` serves two tiers: tool-facing (no session auth, authorized per-caller) and admin (Bearer token from the one-time bootstrap handshake).

```
http://kernel:8103/
├── GET  /health                    — status + default allowlist
│
│  Tool-facing vault (authorized per name+caller):
├── GET  /vault?name=&skill=|mcp=|builtin=       — fetch decrypted secret
├── GET  /vault/exists?name=      — boolean only (no secret value)
│
│  Egress session state (proxy + approval UI):
├── GET  /allowed?session=x
├── GET  /pending?session=x
├── POST /add-domain / /approve-domain / /deny-domain / /remove-domain
├── POST /set-mode
│
│  Admin — require Authorization: Bearer <bootstrap token>:
├── POST /register-admin-token     — one-shot; every call after the first is rejected
├── GET  /vault/list
├── POST /vault/set / /vault/delete / /vault/reveal
└── POST /skills/approve / /skills/deactivate
```
