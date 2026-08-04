"""ToolSpec registry — shared between built-in tools and skill tools.

This module intentionally imports nothing from agent/ or skills/ so it can be
imported freely by any part of the codebase without creating circular deps.

Permission tiers:
    chat   -> all modes
    cowork -> cowork-ask + cowork-full
    full   -> cowork-full only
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


def set_current_session(session_id: str):
    return _current_session.set(session_id)


def get_current_session() -> str:
    return _current_session.get()


@dataclass(frozen=True)
class ToolSpec:
    """Self-describing tool manifest exported at the definition site."""

    fn: Callable[..., Awaitable[Any] | Any]
    name: str
    summary: str                         # one-line description for the system prompt
    description: str                     # full description shown to the model
    permission: str = "chat"            # "chat" | "cowork" | "full"
    guideline: str | None = None         # optional context-sensitive prompt guideline


_PERMISSION_RANK = {"chat": 0, "cowork": 1, "full": 2}


def _allowed(permission: str, mode: str) -> bool:
    """A tool is available in a mode if the mode is permissive enough for it."""
    need = _PERMISSION_RANK[permission]
    have = {"chat": 0, "cowork-ask": 1, "cowork-full": 2}.get(mode, 0)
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


def tool_manifest(specs: list[ToolSpec], mode: str = "chat") -> list[dict]:
    """Serializable manifest (name, summary, description, permission) for UI/API."""
    return [
        {
            "name": s.name,
            "summary": s.summary,
            "description": s.description,
            "permission": s.permission,
            "modes": [m for m in ("chat", "cowork-ask", "cowork-full") if _allowed(s.permission, m)],
        }
        for s in specs
    ]
