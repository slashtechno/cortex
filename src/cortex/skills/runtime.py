"""Helpers a skill's own tool code can import and call at call-time.

`_current_skill` is bound by registry._bind_skill_context() right before a
skill's tool fn runs, mirroring how agent/tools.py's _current_session
contextvar binds the real session id without exposing it as an LLM-fillable
argument. A skill never needs to know its own name to read its config.
"""

from __future__ import annotations

import contextvars

_current_skill: contextvars.ContextVar[str] = contextvars.ContextVar("cortex_current_skill", default="")


def get_config(key: str, default: str | None = None) -> str | None:
    from cortex.skills.registry import read_config

    name = _current_skill.get()
    if not name:
        return default
    return read_config(name).get(key, default)
