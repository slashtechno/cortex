"""Runtime helpers a skill's own tool code can import and call at call-time.

`_current_skill` is bound by registry._bind_skill_context() right before a
skill's tool fn runs, mirroring how agent/tools.py's _current_session
contextvar binds the real session id without exposing it as an LLM-fillable
argument. A skill never needs to know its own name to read its config.

Usage from inside a skill's tool code:
    from cortex.skills.runtime import get_config
    city = get_config("default_city") or "London"
"""

from __future__ import annotations

import contextvars

_current_skill: contextvars.ContextVar[str] = contextvars.ContextVar("cortex_current_skill", default="")


def get_config(key: str, default: str | None = None) -> str | None:
    """Read a config value for the currently executing skill.

    The skill name is resolved automatically from the contextvar set by
    registry._bind_skill_context() before the tool fn runs. Returns the
    default if the key isn't set or if no skill context is active.

    Args:
        key: The config option name (must be declared in the skill's REQUIRES).
        default: Value to return if the key isn't set.

    Returns:
        The config value as a string, or the default if unset.
    """
    from cortex.skills.registry import read_config

    name = _current_skill.get()
    if not name:
        return default
    return read_config(name).get(key, default)
