"""ToolSpec registry — shared between built-in tools and skill tools.

This module intentionally imports nothing from agent/ or skills/ so it can be
imported freely by any part of the codebase without creating circular deps.

Tool axis is a single field, not a three-way tier:
    capability=None      -> safe to run without asking (available in every
                             mode, including basic). Covers pure reads AND
                             mutations whose effect is inert until something
                             else acts on it (remember, schedule_create,
                             skill_propose, vault_request) -- not "read-only"
                             in the literal sense.
    capability="<name>"  -> has an immediate real-world effect (shell exec,
                             file write, HTTP, browser). Unavailable in
                             basic. In ask mode, gated per-call through
                             gate_check() (see cortex.approvals) under this
                             capability, until the user approves it (once or
                             for the session). Runs ungated in dangerous
                             mode.

"Is this safe?" and "which approval bucket does it need?" used to be two
separate fields (safe: bool, capability: str | None) -- but they're the same
fact stated twice: a tool needs approval exactly when it has a bucket to put
that approval in. safe=True with a capability set was a representable but
meaningless state. One field makes that state unrepresentable: most unsafe
tools set capability to their own name (workspace_exec, http_request);
tools that should be approved together as one unit (the browser_* family)
share one explicitly (capability="browser").

The chat *mode* (basic/ask/dangerous, see cortex.mode) is the three-way
concept; the tool itself only ever has this one field.
"""

from __future__ import annotations

import contextvars
import inspect
from dataclasses import dataclass
from typing import Any, Callable, Awaitable

from langchain_core.tools import StructuredTool

# The chat session driving the current agent turn — set once per turn in
# _process_message, read by tools (browser_*) that need the real session id
# without exposing it as an LLM-fillable argument.
_current_session: contextvars.ContextVar[str] = contextvars.ContextVar(
    "cortex_current_session", default="default"
)
_current_model: contextvars.ContextVar[str] = contextvars.ContextVar(
    "cortex_current_model", default=""
)
# The authenticated user driving the current agent turn -- the real value is
# always the literal string "user" (get_user() in web/routes/deps.py; this
# app has no multi-user support), NOT "default". "default" is a distinct,
# separate bucket key used elsewhere for session_id/mode fallbacks when no
# turn is active. Tools that write user-scoped data (facts, sessions) must
# use this, not a hardcoded literal -- see _remember and session_search,
# which used to hardcode "default" and silently wrote to a bucket nothing
# ever read from.
_current_user: contextvars.ContextVar[str] = contextvars.ContextVar(
    "cortex_current_user", default="default"
)


def set_current_user(user: str):
    """Bind the current agent turn's authenticated user to this context.

    Set once per turn in _process_message; read by tools that write
    user-scoped data (remember, session_search) without needing it as an
    LLM-fillable argument.
    """
    return _current_user.set(user)


def get_current_user() -> str:
    """Return the user id driving the current agent turn.

    Falls back to "default" if no turn is active (e.g. during startup or
    testing) -- same fallback shape as get_current_session().
    """
    return _current_user.get()


def set_current_session(session_id: str):
    """Bind the current agent turn's session id to this context.

    Set once per turn in _process_message; read by tools (browser_*)
    that need the real session id without exposing it as an
    LLM-fillable argument.
    """
    return _current_session.set(session_id)


def get_current_session() -> str:
    """Return the session id driving the current agent turn.

    Falls back to "default" if no turn is active (e.g. during
    startup or testing).
    """
    return _current_session.get()


def set_current_model(model: str):
    """Bind the current agent turn's model id to this context.

    Set once per turn in _process_message; read by tools that need
    to know the model's capabilities (e.g. browser_screenshot).
    """
    return _current_model.set(model)


def get_current_model() -> str:
    """Return the model id driving the current agent turn.

    Falls back to "" if no turn is active.
    """
    return _current_model.get()


@dataclass(frozen=True)
class ToolSpec:
    """Self-describing tool manifest exported at the definition site."""

    fn: Callable[..., Awaitable[Any] | Any]
    name: str
    summary: str                         # one-line description for the system prompt
    description: str                     # full description shown to the model
    capability: str | None = None        # None = safe; a string = unsafe, gated
                                          # under this approval bucket. See module
                                          # docstring for why this is one field.
    guideline: str | None = None         # optional context-sensitive prompt guideline


def _allowed(capability: str | None, mode: str) -> bool:
    """A tool is available in a mode if it's safe (no capability), or the
    mode isn't basic. An unrecognized mode is treated as basic -- the most
    restrictive, never the most permissive -- so stale or corrupt state
    fails safe."""
    return capability is None or mode in ("ask", "dangerous")


def get_builtin_specs(specs: list[ToolSpec], mode: str) -> list[ToolSpec]:
    """Return the ToolSpecs available for the given mode."""
    return [s for s in specs if _allowed(s.capability, mode)]


def format_call(name: str, kwargs: dict) -> str:
    """Render a tool call as a short human-readable string for approval banners."""
    parts = ", ".join(f"{k}={v!r}" for k, v in kwargs.items())
    call = f"{name}({parts})"
    return call if len(call) <= 300 else call[:297] + "..."


def gate_check(capability: str, detail: str = "") -> str | None:
    """None if `capability` may run right now, else a message to return to
    the model instead of running it.

    Only applies in the "ask" mode -- basic mode never reaches an unsafe
    tool at all (see _allowed), and dangerous mode is full trust with no
    per-call friction. First call queues a one-time approval request (shown
    as a banner on /chat); the user can approve just that one call or the
    whole capability for the rest of the session (see cortex.approvals).
    """
    from cortex.mode import get_mode
    from cortex import approvals

    session_id = get_current_session()
    if get_mode(session_id) != "ask":
        return None
    if approvals.is_approved(session_id, capability):
        return None
    if approvals.consume_once(session_id, capability):
        return None
    approvals.request(session_id, capability, detail)
    return (f"Waiting for the user to approve '{capability}' access (see the banner in their chat "
            "UI). Tell the user you're waiting for their approval, then stop — don't retry until "
            "they've responded.")


def _build_tool(spec: ToolSpec) -> StructuredTool:
    """Wrap a ToolSpec's fn into a LangChain StructuredTool.

    Unsafe tools get their `.coroutine` swapped for a gated wrapper that
    checks gate_check() before ever calling the real fn -- built once here
    so individual tool functions don't need to remember to call it.
    """
    is_async = inspect.iscoroutinefunction(spec.fn)
    if is_async:
        tool = StructuredTool.from_function(spec.fn, name=spec.name,
                                           description=spec.description, coroutine=spec.fn)
    else:
        tool = StructuredTool.from_function(spec.fn, name=spec.name, description=spec.description)

    if spec.capability is not None:
        capability = spec.capability

        async def _gated(**kwargs):
            msg = gate_check(capability, format_call(spec.name, kwargs))
            if msg is not None:
                return msg
            return await spec.fn(**kwargs) if is_async else spec.fn(**kwargs)

        tool.coroutine = _gated

    return tool


def get_builtin_tools(specs: list[ToolSpec], mode: str) -> list[StructuredTool]:
    """Return LangChain tools available for the given mode."""
    return [_build_tool(s) for s in get_builtin_specs(specs, mode)]


def tool_manifest(specs: list[ToolSpec], mode: str = "basic") -> list[dict]:
    """Serializable manifest (name, summary, description, safe) for UI/API.

    Exposes "safe" (a bool) rather than the raw capability string -- UI/API
    consumers only ever need "does this need approval", not which bucket.
    """
    return [
        {
            "name": s.name,
            "summary": s.summary,
            "description": s.description,
            "safe": s.capability is None,
            "modes": [m for m in ("basic", "ask", "dangerous") if _allowed(s.capability, m)],
        }
        for s in specs
    ]
