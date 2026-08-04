# Cortex — Agent Guide

This file is for AI agents working on the Cortex codebase. For user-facing docs, see [README.md](./README.md). For architecture, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## Quick reference

| What | Where |
|---|---|
| App entry | `src/cortex/main.py` — FastAPI app + lifespan (starts agent, scheduler, heartbeat) |
| Agent | `src/cortex/agent/__init__.py` — LangChain v1 `create_agent` + SSE event bus + model resolution |
| Checkpointer | `src/cortex/agent/checkpointer.py` — `JsonCheckpointer` (LangGraph `BaseCheckpointSaver`, JSON files) |
| Built-in tools | `src/cortex/agent/tools.py` — `ToolSpec` registry (self-describing: name, summary, description, permission, guideline) |
| Artifact hand-off | `src/cortex/agent/artifacts.py` — in-memory store for `render_artifact`'s payload (see "Artifacts" below) |
| MCP integration | `src/cortex/agent/mcp.py` — `MultiServerMCPClient` from `langchain-mcp-adapters` |
| Message helpers | `src/cortex/agent/messages.py` — convert LangChain messages to UI dicts |
| Skill engine | `src/cortex/skills/registry.py` — propose/approve/reject/deactivate, per-file hash-pinning, directory-per-skill store under `data/skills/`; `src/cortex/skills/runtime.py` — `get_config()` for skill tool code |
| Browser | `src/cortex/browser/session.py` (agent-browser CLI wrapper) + `src/cortex/browser/control.py` (take-control lock) |
| Scheduler | `src/cortex/scheduler/__init__.py` — persistent scheduler + Heartbeat + task ledger |
| Memory | `src/cortex/memory/__init__.py` — session index (incl. per-session pinned model), facts, event stream |
| Vault requests | `src/cortex/vault/requests.py` — pending secret-request queue (agent asks, human fulfills) |
| Mode state | `src/cortex/mode.py` — access/egress mode (persisted to JSON) |
| Web routes | `src/cortex/web/__init__.py` — FastAPI APIRouter (chat, tasks, tools, skills, memory, schedule, mcp, settings, browser) |
| Templates | `src/cortex/web/templates/__init__.py` — layout() function + CSS (Primer dark, left-border messages) |
| Components | `src/cortex/web/components.py` — message(), tool_call(), artifact_card(), markdown rendering |
| Vault (cortex side) | `src/cortex/vault/__init__.py` — thin async HTTP client to kernel; no password, no local crypto |
| Kernel admin client | `src/cortex/kernel_client.py` — bootstrap-token handshake + admin API calls (vault set/delete, skills approve/deactivate) |
| Kernel service | `src/cortex/kernel_service/` — separate container/command (`python -m cortex.kernel_service`). Holds `CORTEX_VAULT_PASSWORD` + AES-GCM crypto (`vault_crypto.py`), the only writer to `data/skills/active/` (`skills_admin.py`), the CONNECT egress proxy (`connect_proxy.py`, `egress_state.py`), and the FastAPI admin/vault/skills API (`app.py`). See ARCHITECTURE.md's "Trust boundary: cortex vs kernel". |
| Docker | `Dockerfile` + `docker-compose.yml` — `cortex` and `kernel` are the **same image**, different `command:` |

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

### Skills vs. built-in tools — everything the agent grows for itself is one "skill" concept

A skill can export a *prompt* (SKILL.md — injected into the system prompt), *code* (skill.py's
`TOOLS = [ToolSpec(...), ...]`), or both, plus the *secrets* and *config* those need
(`REQUIRES = {"secrets": [...], "config": [...]}`, or `config:` in SKILL.md frontmatter for a
prompt-only skill). A skill's exported tools are the exact same `ToolSpec` dataclass built-ins
use, same `_build_tool()` wrapping, merged into the same tool list every turn
(`get_builtin_specs(mode) + get_skill_specs(mode)` in `_process_message`) — the agent's
tool-calling loop cannot tell a skill's tool from a built-in. A skill's SKILL.md is merged into
the system prompt the same way (`get_skill_guidance(mode)`).

|  | Built-in | Skill |
|---|---|---|
| Where | `TOOLS` list, `agent/tools.py` (Python source, in the image) | `data/skills/active/<name>/` — a directory (mounted volume) |
| Written by | Us | The agent, via `skill_propose` |
| Takes effect | `docker compose build` | Approved on `/skills` → next turn, no rebuild |

If you're ever tempted to add a fourth "kind" of extensibility concept, don't — the whole point
of this design is that there's exactly one runtime-extension shape (a skill directory) and exactly
two merge points (tools, guidance text). (There used to be a second, unrelated "skills" stub in
`memory.py` — `save_skill`/`get_skills`, a dead JSON-blob store never wired to anything. It's been
removed; if you see a reference to it in old context, it's stale. There was also, for one
iteration of this codebase, a single-file-per-skill `SKILL = ToolSpec(...)` format with no
prompt/config support — that's been superseded by the directory-based `TOOLS = [...]` format
described here; if you see `active/<name>.py` referenced anywhere, it's stale too.)

**Adding a skill programmatically** (not via the agent's own `skill_propose` tool, e.g. for
testing): call `cortex.skills.registry.propose_skill(name, summary, description, prompt="",
code="")` then `approve_skill(proposal_id)`. `code` (if given) must define a module-level
`TOOLS = [ToolSpec(...), ...]` and may define `REQUIRES = {...}`; `prompt` (if given) is SKILL.md
text, optionally starting with a YAML frontmatter block. Declarations live in the content itself
— `propose_skill` has no `secrets_declared`/`permission` side-arguments, deliberately, so a
declaration can't drift from what the code actually does. See `propose_skill`'s own AST-based
validation (`_validate_skill_py`/`_validate_skill_md`) for the exact rules.

### Per-session model

`chat_send` calls `set_session_model(user, session_id, model)` — **never** `save_config()`. Picking a model in the chat input must never touch `config.toml`'s global default; it only pins that one session. `_process_message` resolves the model as: explicit `message["model"]` → `get_session_model(user, session_id)` → `_build_model`'s own fallback to `config.toml`. If you're touching model selection, keep it this way — a prior version wrote the picker's choice straight to `config.toml`, silently changing every other session's default.

### Task ledger scope

`record_task()` is for **autonomous** work only — `background_task`, scheduled runs, heartbeat. `chat_send` deliberately does *not* call `record_task()` for ordinary interactive messages (a prior version did, and `/tasks` filled up with routine chat turns the user could already see in the conversation). `update_task_status()` no-ops safely if the id isn't in the ledger, so this is safe to leave that way — don't re-add a ledger write to the interactive chat path.

### Secret isolation

Tools fetch secrets from kernel's vault API at call time — never from container env vars, and
**never with an env-var fallback on a miss**:

```python
async def get_secret(name: str, skill: str = "", mcp: str = "", builtin: str = "") -> str | None:
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(f"{KERNEL_URL}/vault",
                                 params={"name": name, "skill": skill, "mcp": mcp, "builtin": builtin})
        if resp.status_code == 200:
            return resp.json().get("value")
    return None
```

Never add an env-var fallback here for any reason — any tool could then read `CORTEX_VAULT_PASSWORD`
itself just by requesting that name.

`cortex` never holds `CORTEX_VAULT_PASSWORD` at all — only `kernel` does (a separate container,
`src/cortex/kernel_service/vault_crypto.py`, PBKDF2 600k + AES-256-GCM). kernel also checks the
caller identity (`skill=`/`mcp=`/`builtin=`) against that caller's own declared secrets before
returning anything — no identity, no match, no secret. See ARCHITECTURE.md's "Trust boundary:
cortex vs kernel" for why this split exists.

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

The model dropdown is populated from the live Ollama Cloud `/v1/models` endpoint (cached 60s). All 18 current models support tool calling. The picker pins a model to the *current session only* (see "Per-session model" above), not a global default. Thinking effort (off/low/medium/high/max) is configurable per model; only applied for thinking-capable models (prefix allowlist). Provider is fixed to Ollama Cloud.

### Skill engine internals

`cortex/skills/registry.py`, a directory per skill under `data/skills/`. **`active/` is a
read-only mount in cortex now** — `cortex.skills.registry` only ever *reads* it. Writing to it
happens in a different container entirely (`cortex.kernel_service.skills_admin`, see
ARCHITECTURE.md's "Trust boundary" section):
- `propose_skill()` writes only to `pending/<id>/`, still local to cortex. `approve_skill()` and
  `deactivate_skill()` in `registry.py` are now thin async clients (`cortex.kernel_client`) that
  call kernel's admin API — `registry.py` itself has no code path that writes to `active/`, and
  structurally cannot: the volume is mounted `ro` here. `reject_skill()` is the one exception that
  stays a local file move — `rejected/` is inert (never imported), so no boundary applies.
- `cortex.kernel_service.skills_admin.approve_skill()` (kernel-side, the one that actually writes)
  hashes **every file** the skill contains (not just one entry point) into `manifest.json`'s
  `files` map, using `cortex.skills.util.sha256`/`slugify` — the *same* functions
  `registry.py`'s `_sha256`/`_slugify` now just alias, so both sides can never drift out of sync
  on what a given file/name hashes/slugifies to. `_verify_integrity()` (still in `registry.py`,
  a read-only check) re-checks each hash **and** that the on-disk file set exactly equals the
  manifest's — an extra unreviewed file the entry point could import is the bypass a single-file
  hash pin wouldn't catch.
- There's no `.warning` sentinel file anymore — cortex can't write into `active/` to leave one.
  `list_active()` and `get_skill_guidance()` both call `_verify_integrity()` fresh on every call
  instead; `_load_all_specs()` just logs a warning to stderr and skips loading. If you add a
  caller that needs "is this skill currently broken," call `_verify_integrity()` yourself rather
  than looking for a file.
- Config *values* moved to `skills/config/<name>.json` — a plain directory on the ordinary shared
  volume, **not** inside `active/<name>/` (which cortex can't write to). Config *schema*
  (`REQUIRES["config"]` / SKILL.md frontmatter `config:`) is still part of the hashed, reviewed
  content inside `active/`; only the *values* live outside it, same "not reviewed content" reasons
  as before (`write_config()` / the agent's `skill_configure` tool still work exactly as before).
- The loaded-specs cache (`_cached_specs`) is invalidated by `approve_skill()`/`deactivate_skill()`
  in `registry.py` right after each kernel call succeeds — not by polling mtimes. `get_skill_guidance()`
  is deliberately **not** cached (cheap — a few file reads — and must reflect a live config edit on
  the very next turn).
- **Every `ToolSpec` field with no dataclass default (`fn`, `name`, `summary`, `description`) must
  be checked present in `_validate_skill_py()`.** Found empirically: a proposal once omitted
  `summary=`, passed a check that only required `fn`/`name`, got approved, and only failed — as a
  `TypeError` in kernel's logs — when the loader actually tried to import it after approval.
  Validate every required field at proposal time, not just enough to not-crash the validator itself.
- `_bind_skill_context()` wraps a skill's tool `fn` (to bind `cortex.skills.runtime._current_skill`
  before it runs) with `functools.wraps(original_fn)` — **required**, not cosmetic: `_build_tool()`
  inspects the fn's signature to build the LangChain tool schema, and a bare
  `async def wrapped(*args, **kwargs)` with no `functools.wraps` loses the original signature,
  breaking every call with a missing-argument error. If you touch this wrapper, keep the `functools.wraps`.
- **Circular import gotcha**: `cortex.skills.registry` imports from `cortex.agent.tools` (for `ToolSpec`/`_allowed`/`_build_tool`). `cortex.agent.__init__` therefore imports `cortex.skills.registry` *lazily inside `_process_message`*, not at module scope — importing it at module scope there creates a circular import (`agent.__init__` → `skills.registry` → `agent.tools` → back to `agent.__init__` before it's finished initializing). Keep that import lazy if you touch it.

### Browser subsystem

`cortex/browser/session.py` shells out to the `agent-browser` CLI per call (`--session <id> <command> ...`); agent-browser's own daemon keeps the browser process alive between calls. Two things only became apparent by running it for real, not from `--help`:
- `stream enable` errors if streaming is already on (it's on by default per-session) — `ensure_stream()` checks `stream status` first.
- The CLI's `--json` output nests everything under a `data` key — unwrapped in `stream_status()`/`ensure_stream()` so callers just get `{"port": ...}` directly.

Every user/LLM-supplied string reaching the subprocess (`url`, `selector`, `key`, `session`) goes through `_check_value()` (rejects a leading `-`) and a `--` separator before the value — a URL/selector starting with `-` would otherwise be read as a CLI flag (argument injection). Session ids are also constrained to `^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$` (note: no *leading* dash, even though dashes are allowed elsewhere in the string) at both the HTTP boundary (`_valid_session_id()` in `web/__init__.py`) and the subprocess boundary (`_SESSION_RE` in `browser/session.py`) — defense in depth.

The current session's browser context is resolved via `get_current_session()`/`set_current_session()`, a `contextvars.ContextVar` set once per turn in `_process_message` — **not** an LLM-fillable tool argument. Don't add a `session_id` parameter to a `browser_*` tool's signature; the agent shouldn't be able to target another session's browser.

`/browser/ws` proxies to agent-browser's own stream WebSocket (bound to `127.0.0.1:<port>` inside the container, not exposed by docker-compose). It validates the WebSocket's `Origin` header against `Host` before accepting — WS handshakes aren't covered by the browser's same-origin policy the way fetch/XHR are, so this is the actual CSWSH defense, not just the auth cookie check.

### Artifacts

`render_artifact` (and `browser_screenshot`) return a short `"ARTIFACT:<id> ..."` marker as the tool's LLM-visible result — the real payload lives in `cortex.agent.artifacts` (`store()`/`get()`), so a large HTML/SVG blob doesn't bloat the conversation's token count. The SSE handler in `_process_message` checks *any* tool's result for that prefix (not just `render_artifact` by name) and renders `artifact_card()` in its place. `artifact_card()` entity-encodes newlines (`&#10;` instead of `\n`) in the `srcdoc` attribute — SSE payloads get their raw `\n` stripped before going over the wire (see "SSE data" gotcha below), which would otherwise mash multi-line HTML/CSS/JS onto one line and break it.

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

# Test vault API — needs an authorized caller identity (skill=/mcp=/builtin=) or it's a 403 by design
docker exec cortex curl "http://kernel:8103/vault?name=OLLAMA_TOKEN&builtin=web_search"

# Vault admin routes need the bootstrap token, which only lives in cortex's own process memory —
# there is deliberately no way to curl /vault/set or /skills/approve from a shell in either
# container. Use the /settings and /skills web UI, or cortex.kernel_client from a Python shell
# inside the cortex container (it holds the token in memory once cortex has started).

# Test scheduler
docker exec cortex python3 -c "from cortex.scheduler import get_tasks; print(get_tasks())"

# Check task ledger (autonomous runs only — not ordinary chat)
docker exec cortex cat /app/data/tasks_ledger.json | python3 -m json.tool | head -20

# Check mode persistence
docker exec cortex cat /app/data/mode.json

# List active/pending skills (list_active/list_pending are still plain sync reads — active/ is
# just read-only, not async — only approve/reject/deactivate became async, since only those call kernel)
docker exec cortex python3 -c "from cortex.skills.registry import list_active, list_pending; print(list_active()); print(list_pending())"

# Check a session's pinned model
docker exec cortex python3 -c "from cortex.memory import get_session_model; print(get_session_model('user', '<session_id>'))"

# Login (get password from logs)
PWD=$(docker compose logs cortex 2>&1 | grep 'Generated admin password' | grep -oP '\w+$')
curl -s -c cookies.txt -X POST http://localhost:18789/login -d "password=$PWD"
```

## Gotchas

- **Vault API**: Tools AND the agent must call `http://kernel:8103/vault?name=XXX&skill=|mcp=|builtin=` — not `os.environ`, and never add an env-var fallback (see "Secret isolation" above). No caller identity → 403 by design.
- **Cowork Full**: The proxy still routes all traffic in full mode — it just passes everything through. The `cortex` container is the network *and* filesystem boundary for the agent — but `kernel` (vault password, `data/skills/active/` write access) is a genuinely separate container even in Cowork Full. `workspace_exec` having a full shell in `cortex` does not give the agent kernel's credentials — see ARCHITECTURE.md's "Trust boundary: cortex vs kernel".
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
- **Skills vs. the old memory "skills" stub**: `memory.save_skill`/`get_skills` used to exist and is gone — it was dead code unrelated to the real skill engine. If old context/notes mention it, it's stale; `cortex.skills.registry` is the only "skills" concept now.
- **Task ledger ≠ chat history**: `chat_send` does not call `record_task()`. Only `background_task`, scheduled runs, and heartbeat runs show up in `tasks_ledger.json`/`/tasks`. Don't add a ledger write to the interactive chat path — it'll flood `/tasks` with routine messages again.
- **Model picker writes to the session, not config.toml**: `set_session_model()`, never `save_config()`, from the chat picker. `config.toml`'s model is the *global* default, changed only from `/settings`.
- **Timestamps in `cortex.skills.registry` and `cortex.web.components.relative_time`**: ISO 8601 strings (`datetime.now(timezone.utc).isoformat()`), not epoch floats — `relative_time()` expects ISO and silently mis-renders epoch numbers. `cortex.vault.requests` is the one place still using `time.time()` (not rendered via `relative_time`, so harmless today, but don't copy that pattern elsewhere).
- **CLI subprocess args need `--` + a leading-dash check**: any user/LLM-supplied string passed to an external CLI (see "Browser subsystem" above) needs both a `--` separator before it and a check that it doesn't start with `-`, or it can be read as a flag instead of a value. Verified concretely: `agent-browser open --profile=/etc/passwd` was accepted as a URL before this was added.
- **WebSocket routes need their own Origin check**: FastAPI's `Depends(require_user)` cookie auth doesn't protect a `@router.websocket` route from cross-site WebSocket hijacking — browsers don't apply the same-origin policy to the WS handshake the way they do to fetch/XHR. Compare `Origin` to `Host` yourself (see `/browser/ws`).
