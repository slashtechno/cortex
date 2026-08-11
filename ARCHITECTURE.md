# Cortex Architecture

## Overview

Cortex is a Claude Cowork-style autonomous agent. The user gives a goal through a web UI. The agent thinks (via an Ollama Cloud model), decides which tools to call, executes them, observes the results, and remembers what it learned. It can work autonomously in the background, schedule itself to wake up later, and run concurrent tasks — all streamed to the UI in real-time via SSE.

It ships with a deliberately small built-in toolset and grows the rest itself at runtime: when it needs a capability it doesn't have, it writes a skill, a human reviews and approves it on `/skills`, and it's usable immediately — no rebuild. See "Self-Improvement" below.

## Containers

Three Docker containers, all built from the *same* image (different `command:`). Two Docker networks: `internal` (`internal: true`, no route to the internet — cortex, kernel, sandbox, for everything purely inter-service: vault, admin, skills, sandbox exec/browse RPCs, kernel's CONNECT proxy) and `core` (normal bridge, **cortex + kernel only** — the published port, and real internet access for both).

`sandbox` is the *only* service isolated from the internet: it's on `internal` alone, so it's physically incapable of reaching out except by handing kernel a `CONNECT host:port` over `internal`. `cortex` is a normal, internet-capable container like any other — it doesn't need network isolation the way `sandbox` does, because it never executes adversary-authored shell commands (see "Trust boundary" below). This is a two-network design on purpose, not three: an earlier pass isolated `cortex` too and had to reopen a narrow `web`-only network just for the published port (`internal: true` networks can't publish ports at all — a hard Docker constraint, confirmed against Docker's own docs). Isolating `cortex` bought nothing `core` doesn't already give it, since `cortex` was never the threat surface `sandbox` is.

```
┌────────────────────────── internal (no route out) ───────────────────────────┐
│                                                                                │
│   ┌──────────────┐            ┌────────────────────────────┐   ┌──────────┐  │
│   │    cortex    │◄──────────►│          kernel            │◄─►│ sandbox  │  │
│   │   :18789     │            │  CONNECT tunnel :8102       │   │  :8104   │  │
│   │              │            │  Admin/vault/skills :8103   │   │          │  │
│   │  Web UI      │            └───────────┬────────────────┘   │workspace_│  │
│   │  Agent       │                        │                     │exec = the│  │
│   │  Scheduler   │         writes only:   │                     │real shell│  │
│   │  Heartbeat   │         active/, vault.json.enc              └────┬─────┘  │
│   │  Memory      │◄──────────────────────►│  sandbox_workspace vol  │        │
│   │(no real shell)│           ┌────────────────────────────┐        │        │
│   └──────┬───────┘            │ cortex_skills_active vol   │        │        │
│          │        ◄──ro───────│   (data/skills/active/)   │        │        │
│          │                    └────────────────────────────┘        │        │
└──────────┼───────────────────────────────────────────────────────────┼───────┘
           │ (core network,                              no route out ─┘
           │  publish + internet)
           ▼
     host :18789 ◄──────────────── kernel also on `core`:
     Internet ◄─────────────────────► real internet access, shared by cortex + kernel
```

### Services

| Service | Image | Command | Ports | Networks | Purpose |
|---|---|---|---|---|---|
| `cortex` | same as build | `uvicorn cortex.main:app` | 18789 (published) | internal, core | Agent + web UI + scheduler |
| `kernel` | same image | `python -m cortex.kernel_service` | 8102, 8103 | internal, core | CONNECT tunnel + vault + skill-approval trust root |
| `sandbox` | same image | `python -m cortex.sandbox_service` | 8104 | internal | Runs every `workspace_exec` shell command; no other volumes, no vault/admin-token access, no internet route except via kernel |

## Trust boundary: cortex vs kernel vs sandbox

Three-way split, each cutting off a different thing the agent must not control directly:

- **`kernel`** holds everything that must survive the agent being fully compromised: vault password, `data/skills/active/` write authority, the admin bootstrap token, egress policy state. See below.
- **`sandbox`** holds the *blast radius* of `workspace_exec`. It runs arbitrary, agent-directed shell text (`asyncio.create_subprocess_shell`), so it gets none of the sensitive mounts or env vars any other service has — no `cortex_data`, no vault, no admin token — and, since it's the only service on `internal` alone, no network route out at all except through kernel. If a prompt-injected command fully owns this container, it still can't reach the vault, rewrite a skill, or reach the internet on its own.
- **`cortex`** is what's left: the web UI, agent loop, and everything that parses adversarial content (web pages, MCP responses, search results) — the largest, messiest process, and deliberately the one with no real shell and no secrets to leak. It does have direct internet access (`core`), same as any normal container — that's fine specifically because it can't be handed arbitrary commands to run. Every tool that fetches an agent-chosen, potentially attacker-influenced URL — `http_request` (`sandbox_service`'s `/fetch`), the isolated browser (`sandbox_service/browser.py`), and page-fetching via the Exa MCP server (still server-side on Exa's infra, same IP-honesty property) — now runs its real network I/O in `sandbox`, gated structurally by `sandbox`'s network topology rather than by cortex's own code choosing to route through kernel's proxy. `cortex` no longer carries `HTTPS_PROXY`/`HTTP_PROXY` env vars at all (see docker-compose.yml) — there's nothing left in this container that needs them. **One deliberate, opt-in exception**: real-browser mode (see "Real-browser mode" under Supervised Browser below) attaches to the user's own already-running Chromium-based browser via CDP and skips kernel's proxy entirely by design — it has to stay in `cortex`, not `sandbox`, because only `cortex` has a route to `host.docker.internal` (see docker-compose.yml's `extra_hosts`); `sandbox` is `internal`-only and physically can't reach it.

- **Vault password + decrypt logic** live only in `kernel`. `cortex` has no `CORTEX_VAULT_PASSWORD` and no local decrypt path — the Settings UI's vault routes and `_get_secret()` are thin HTTP clients.
- **`data/skills/active/` write authority** lives only in `kernel`. It's a separate Docker volume (`cortex_skills_active`), mounted read-write in `kernel` and **read-only in `cortex`** — a Docker-level mount restriction, not an application check. `/skills` approve/reject/deactivate call kernel's admin API.
- **Vault reads are authorized per caller.** Kernel's tool-facing `GET /vault?name=&skill=|mcp=|builtin=` only returns a secret if the named caller's own declared secrets include that name. No caller identity → denied.
- **Kernel's admin routes** require a Bearer token that `cortex`'s FastAPI process generates in memory at import time and registers with kernel exactly once, before serving. The token is never written to an env var or disk — a `workspace_exec` subprocess (which now runs in `sandbox`, with no path to this token at all) cannot read or forge it.
- **`auth.json`'s JWT signing secret is generated fresh in process memory** and never persisted — sessions don't survive a restart.
- **cortex and kernel must be recreated together after a rebuild.** Kernel accepts admin-token registration exactly once per process lifetime; recreating only `cortex` leaves kernel holding a stale token and `cortex`'s own startup `register()` call 403s. Use `docker compose up -d cortex kernel` (or `--force-recreate` both), never `restart`/`up -d` on just one.

> **Do not add `cap_add: [SYS_PTRACE]` or `privileged: true`** to the `cortex` service. Reading another process's memory needs `CAP_SYS_PTRACE`, which Docker containers don't have by default. That assumption is load-bearing.

## Egress + mode gating

Two separate questions, deliberately kept separate:

- **Does `sandbox` traffic reach kernel at all?** Structural, always-on, mode-independent, and this is the one that actually matters: `sandbox` runs adversary-controlled shell text (`workspace_exec`), so `HTTPS_PROXY`/`HTTP_PROXY` env vars — which only a *cooperative* client honors — aren't real enforcement (`curl --noproxy '*'`, a raw socket, `nc` all ignore them; confirmed empirically before this fix). `sandbox` sits only on the `internal` network (`internal: true`, no default route to the internet at all); `kernel` is also on `core`, which has a real route out. There is no wire for `sandbox` to reach the internet on except by handing kernel a `CONNECT host:port` — regardless of mode.

  `cortex` is a different case: it has real internet access via `core` (same as `kernel`), but nothing that runs there anymore needs kernel's proxy. Model inference (`agent/__init__.py`'s `_get_inference_http_client`) always bypasses kernel entirely, unconditionally, since `[model]`/`[classifier]` `base_url` is a fixed, admin-configured endpoint, never an agent-chosen or attacker-influenced URL -- kernel's proxy was never actually gating anything for inference, only adding a dependency on kernel being able to reach the configured endpoint (which broke for local/non-HTTPS targets: kernel's CONNECT proxy can't forward plain HTTP, confirmed empirically). The isolated browser (`browser_open`/`click`/etc.) used to run in `cortex` with a loopback relay stamping session identity onto kernel's proxy from here; it now runs in `sandbox` instead (`sandbox_service/browser.py` carries that same relay, `cortex/browser/session.py` is just an RPC client to it now), so that gating is structural the same way `workspace_exec`'s is, not code-level. Only real-browser (CDP-attach) mode is still local to `cortex`, and that's deliberate: its traffic is meant to skip kernel's proxy entirely, and it needs the `host.docker.internal` route only `cortex` has. `cortex` overall is contained by "never executes adversary-authored shell commands," not by having no other route.
- **What does kernel then allow on that one path?** Tier policy, enforced entirely inside `connect_proxy.py` / `egress_state.py`:

| Tier | Network |
|---|---|
| **Basic** | Proxy allowlist only |
| **Ask** | Proxy + per-session user-approved domains |
| **Dangerous** | Direct internet (proxy passes everything through, but still transits kernel) |

Session identity reaches kernel two ways, depending on what the client is capable of sending: an explicit `X-Session-Id` header (cortex's own httpx calls, and the isolated browser's per-session loopback relay, now in `sandbox_service/browser.py` since that's where agent-browser itself runs — headless Chromium never sends `Proxy-Authorization` even when challenged, confirmed empirically), or `Proxy-Authorization: Basic <session:x>` (curl-like clients, including `sandbox`'s `workspace_exec`/`/fetch`, which do send it preemptively). Either way, session id is client-asserted, not a credential — what's actually protected is `mode`, which kernel only ever reads from its own server-side session state, never from a request header.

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

Each run gets a unique `stream_id` (random, distinct from `session_id` — a session has many runs over its life) so concurrent runs on the same session get independent streams. Events: `tool_start`, `tool_end`, `response_chunk`, `done`.

Tool calls render as a collapsible accordion (click to expand, only one open at a time).

**SSE and a plain reload must render identical state.** The `"done"` event's payload is `{"text": ..., "role": "assistant" | "error"}`, not a bare string — `chat_stream` renders it with that role, and `chat_page`'s reload path renders the same information by merging `role == "error"` entries from `get_session_events()` (the ephemeral per-turn event log) into the checkpoint-derived message list. Before this, `"done"` always hardcoded `role="assistant"` live, so a stopped or failed run looked like a normal reply in the live view and only showed as a labeled error after a reload — the single biggest source of "SSE and normal requests feel different" complaints. Any new live-only rendering path needs the same treatment: whatever a reload would show for that state, the live path must show too.

**Two more of the same class of bug, both in `_stream_div_html()`:**
- `agent/__init__.py`'s `on_tool_end` handler received a `ToolMessage` object from `astream_events`, not a plain string, so `str(tool_output)` produced its repr (`"content='...' name='...' tool_call_id='...'"`) instead of the actual return value — the `ARTIFACT:` prefix check never matched live, so `render_artifact`/`browser_screenshot` results rendered as a generic tool-call card instead of the actual image, live only (a reload read `ToolMessage.content` correctly via the checkpoint and always showed it right). Fixed by unwrapping `.content` before any string check.
- The tool_start/tool_end sub-divs used to be children of the same wrapper that `"done"` replaced via `hx-swap="outerHTML"` — so every tool card a run had rendered (including anything OOB-swapped into them, like `artifact_card()`) was deleted the instant the run finished, live, with no reload; a reload showed everything correctly because it re-derives from the checkpoint. Fixed by no longer nesting anything durable inside the disposable wrapper: `"done"` now OOB-replaces only `#run-status-<stream_id>` (the thinking indicator + streamed text), and the `sse-swap="done"` element itself carries `hx-swap="none"` — it exists purely to trigger htmx into processing that OOB payload, not to be a swap target itself. Tool cards, once rendered, are never touched again.

### Run state, steering, and stopping (`runstate.py` / `steering.py`)

Two small modules, deliberately kept separate — run *lifecycle* vs. message *content* are different concerns:

- **`steering.py`** owns `_STEERING_QUEUE[session_id]`, pure in-memory (a queued redirect only makes sense for a run still live in this process). `agent/__init__.py`'s `_drain_astream_events()` checks it after every `on_tool_end`; a hit makes the run loop start a new turn with the steer text instead of returning.
- **`runstate.py`** owns "is this session running, and how do I stop it" — the durable half:
  - `start_run(user, session_id, stream_id)` writes a marker to `data/memory/sessions/<user>/running.json` and registers an in-process `asyncio.Event` (the stop signal), returned to the caller.
  - `end_run(...)` clears both, called from `_process_message`'s `finally`.
  - `get_running_stream(user, session_id)` — the durable, correctly-keyed replacement for the old `has_running_agent()`, which used to check `stream_id.startswith(session_id)` and, because `stream_id` is a random UUID unrelated to `session_id`, almost never actually matched. That bug meant two messages sent close together could start two concurrent LangGraph runs against the same checkpoint thread — a major source of the reactivity bugs this system replaced.
  - `request_stop(session_id)` sets the Event.
  - `reconcile_orphaned_runs()`, called once from `main.py`'s `lifespan` before serving any request: every marker left on disk at startup belonged to a run that died with the previous process (crash, redeploy, the machine sleeping) without reaching its own `finally`. Each gets an "Agent run interrupted — server restarted" error event appended to its session log and its ledger task marked failed, so the UI shows what happened instead of looking stuck forever.

**Interrupting a run**: `_process_message`'s loop runs each turn (`_drain_astream_events()`) as its own `asyncio.Task`, raced against `stop_event.wait()` via `asyncio.wait({consume, stop_wait}, return_when=asyncio.FIRST_COMPLETED)`. If the stop event wins, the turn task is cancelled directly — this interrupts mid-model-call or mid-tool, not just at the next tool boundary the way a polled flag would. `_drain_astream_events()` must stay cancellable: no code inside it should swallow `CancelledError` or block without awaiting.

### Frontend reactivity: one poll drives everything

`GET /chat/status` (~3s interval, one `hx-trigger="load, every 3s"` div) is the single source of "what's happening right now" for the whole page — it replaces what used to be three separate polls (domain/vault/approval banners) plus an SSE-open/close listener that tracked the stop button. The response is `hx-swap-oob` fragments only (`hx-swap="none"` on the trigger div): the three banner divs, plus `#run-state` carrying `data-running`/`data-stream-id`. app.js listens for `#run-state`'s OOB swap and (a) toggles the stop button, (b) if a run is active but this tab has no SSE connection yet, fetches `/chat/reconnect?stream_id=...` (same `_stream_div_html()` fragment `chat_send` uses) and injects it via `htmx.process()`.

`chat_page` (full `/chat` load) and `chat_new` (the `/chat/new` fragment for a blank session) both render through one shared `_chat_shell_html()` in `web/routes/chat/partials.py` — previously two hand-copied ~90-line blocks that had drifted (the stop button `id` existed in one and not the other). Because both paths now render identical markup and poll the same endpoint, reload and hx-boost navigation can no longer disagree about run state.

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
    permission="basic",   # "basic" | "ask" | "dangerous"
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

### Real-browser mode — a deliberate exception to the trust boundary

Off by default, explicit per-session opt-in (`cortex.real_browser`, toggled in the chat header, never auto-detected). When on, `browser_*` tools attach via CDP to a Chromium-based browser the user runs on the host themselves, instead of the sandboxed Chromium above. `agent-browser --cdp` only accepts a bare port or a full `http://`/`ws://` URL, never `host:port` -- `cortex/browser/session.py`'s `_run_cdp` builds that URL itself from `[real_browser]` config.

**Enabling it**: some Chromium-based browsers expose a runtime toggle at `<browser>://inspect/#remote-debugging` -- checking "Allow remote debugging for this browser instance" got CDP reachable on port 9222 immediately in testing, with no relaunch needed (the checkbox's own displayed state can lag a page reload; the underlying mechanism triggering this wasn't independently confirmed beyond that outcome). If that toggle isn't available: quit the browser fully and relaunch with `--remote-debugging-port=9222` as a launch argument (e.g. `open -a "<Browser>" --args --remote-debugging-port=9222` on macOS; see `config.toml`'s `[real_browser]` block for the port) -- this only takes effect at process start, an already-running instance ignores new launch args. Either way, to see what's actually reachable over that port -- confirm it's listening, see open tabs/targets, or manually drive DevTools against the same target the agent connects to -- open `chrome://inspect/#devices` in any Chromium-based browser and add `localhost:9222` under "Discover network targets."

**The Host-header trap**: Chromium's DevTools HTTP server rejects any request whose `Host` header isn't `localhost` or an IP literal (its own anti-DNS-rebinding check) -- confirmed empirically, a request with `Host: host.docker.internal` gets a bare 500 with no body, the identical request with `Host: <host.docker.internal's resolved IP>` gets 200. `_run_cdp` resolves the configured host to an IP via `socket.gethostbyname` before handing the URL to `agent-browser`, specifically to avoid this.

This is named here because it breaks an invariant the rest of "Trust boundary" section describes as universal: **that browser's traffic never transits this container and never passes through kernel's egress proxy** — no session-tier enforcement, no domain allowlist, nothing kernel does for every other network path in Cortex applies to it. There is also, by explicit user decision, no scoped profile or domain allowlist at the CDP layer either. The only safeguards are:

- `cortex.tools.spec._risky` — a classifier gate (`cortex.classifier`) that pauses a `browser_*` call for human approval when it judges the action real-world irreversible (sends money/a real message, changes real account security, agrees to a binding contract, exfiltrates real private data — see `classifier.py`'s `_SYSTEM_PROMPT` for the exact bar), in every mode (unlike the capability-approval gate, which is a no-op in dangerous mode). Deliberately narrow — routine navigation/reading/form-filling never pauses, only actions with real-world stakes do, so the gate stays worth reading instead of becoming a reflexive click-through. Not a security boundary — it's an LLM judging content a malicious page could itself try to steer, so it can only ever route toward a human, never substitute for one. See `_risky`'s and `cortex.classifier`'s docstrings.
- The user actively watching, by their own choice, in place of structural containment.

If this ever needs hardening, the two options considered and deferred were a domain allowlist enforced at the CDP layer, or a dedicated browser profile holding only chosen logins rather than the user's full identity — see the module docstrings in `cortex/real_browser.py` and `cortex/browser/session.py`.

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
