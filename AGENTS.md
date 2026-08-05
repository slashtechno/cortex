# Cortex — Agent Coding Guide

For user docs see README.md; for operations see OPERATIONS.md; for system design see ARCHITECTURE.md; for writing skills see EXTENDING.md.

## Patterns

**Adding a built-in tool:** write a plain function in `agent/tools.py`, add a `ToolSpec` entry, rebuild.

**Skill anatomy:** a directory with `skill.py` (tools), `SKILL.md` (guidance), or both.

**Skill tools** — `skill.py`:
```python
from cortex.agent.tools import ToolSpec
TOOLS = [
    ToolSpec(fn=_my_tool, name="my_tool",
             summary="One-liner.", description="Args: arg (type): desc",
             permission="basic")
]
```
`fn`, `name`, `summary`, `description` required. `permission` (`"basic"` | `"ask"` | `"dangerous"`) defaults to `"basic"`. Use `async def` for I/O.

**Skill guidance** — `SKILL.md`: plain markdown injected into the system prompt. Declare config in YAML frontmatter; read with `get_config("skill_name", "key")`.

**Secrets in skills:** declare in `REQUIRES = {"secrets": ["KEY"]}` and fetch at call time with `cortex.vault.get_secret("KEY")`. Never store secrets in variables, files, or skill code.

**Circular import guard:** `agent/__init__` imports `skills/registry` lazily inside `_process_message` — not at module scope.

**Per-session model:** `set_session_model()`, not `save_config()`. The picker pins to that session only.

**Task ledger:** `record_task()` is for autonomous runs only (background, scheduled, heartbeat). Ordinary chat does NOT write to it.

## Conversation Model — Multi-day, Interruptible Sessions

Cortex is optimized for long, multi-day autonomous workloads. The conversation model is **not** a simple human-agent-human-agent turn-taking pattern. Both parties can interrupt each other and wait:

```
human-agent-human-agent<couple hours>-agent-agent-human-human-human-agent-agent
```

This is implemented via steering (pi-inspired): user messages sent mid-run are queued and injected after the current tool finishes, before the next LLM call. The agent continues from where it was, now responding to the new input — no separate message card, no blocking.

- `_STEERING_QUEUE[session_id]` — pending steer messages (checked at every `tool_end`)
- `_STOP_FLAGS[session_id]` — True to cancel at next `tool_end` check
- `_process_message` runs as a `while True` loop; steer injects a new HumanMessage into the next iteration

## Gotchas

- SSE data must not contain raw newlines — flatten HTML with `.replace("\n", "")`.
- `functools.wraps` required when wrapping skill tool functions — or `_build_tool()` loses the signature and every call fails.
- Every `ToolSpec` required field must be validated in `_validate_skill_py()` at proposal time.
- Timestamps are ISO 8601 strings, not epoch floats — `relative_time()` silently misrenders epochs.
- CLI subprocess args need `--` + a leading-dash check to prevent flag injection.
- WebSocket routes need their own `Origin` vs `Host` check (see `routes/browser.py`).
- `active/` is read-only from `cortex` — writing happens in `kernel_service.skills_admin`.
- `get_skill_guidance()` is deliberately not cached — must reflect live config edits on the next turn.
- Artifact `srcdoc` uses `&#10;` not literal `\n` — SSE flattens newlines before sending.
- `$var` placeholders in SKILL.md use `string.Template`, not `str.format` — literal `{`/`}` in guidance text would break.
