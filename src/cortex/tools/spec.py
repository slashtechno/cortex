"""ToolSpec registry — shared between built-in tools and skill tools.

This module intentionally imports nothing from agent/ or skills/ so it can be
imported freely by any part of the codebase without creating circular deps.

Permission tiers:
    basic     -> all modes
    ask       -> ask + dangerous
    dangerous -> dangerous only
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
    permission: str = "basic"           # "basic" | "ask" | "dangerous"
    guideline: str | None = None         # optional context-sensitive prompt guideline


_PERMISSION_RANK = {"basic": 0, "ask": 1, "dangerous": 2}


def _allowed(permission: str, mode: str) -> bool:
    """A tool is available in a mode if the mode is permissive enough for it.
    An unrecognized mode gets rank 0 (basic) -- the most restrictive, never
    the most permissive -- so stale or corrupt state fails safe."""
    need = _PERMISSION_RANK[permission]
    have = _PERMISSION_RANK.get(mode, 0)
    return have >= need


def get_builtin_specs(specs: list[ToolSpec], mode: str) -> list[ToolSpec]:
    """Return the ToolSpecs available for the given mode (filtered by permission)."""
    return [s for s in specs if _allowed(s.permission, mode)]


def _build_tool(spec: ToolSpec) -> StructuredTool:
    """Wrap a ToolSpec's fn into a LangChain StructuredTool."""
    if inspect.iscoroutinefunction(spec.fn):
        return StructuredTool.from_function(spec.fn, name=spec.name,
                                           description=spec.description, coroutine=spec.fn)
    return StructuredTool.from_function(spec.fn, name=spec.name, description=spec.description)


def get_builtin_tools(specs: list[ToolSpec], mode: str) -> list[StructuredTool]:
    """Return LangChain tools available for the given mode."""
    return [_build_tool(s) for s in get_builtin_specs(specs, mode)]


def tool_manifest(specs: list[ToolSpec], mode: str = "basic") -> list[dict]:
    """Serializable manifest (name, summary, description, permission) for UI/API."""
    return [
        {
            "name": s.name,
            "summary": s.summary,
            "description": s.description,
            "permission": s.permission,
            "modes": [m for m in ("basic", "ask", "dangerous") if _allowed(s.permission, m)],
        }
        for s in specs
    ]
