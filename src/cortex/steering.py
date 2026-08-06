"""Steering — mid-run redirect queue for Cortex (pi-inspired).

User messages sent while the agent is mid-run are queued as "steering"
messages and delivered after the current tool finishes, before the next
LLM call. This lets the agent course-correct without waiting for the
current operation to complete.

Steering delivery is "immediate" mode (pi's default): checked after
every tool_end event. The agent's context still contains all prior
messages, so it reasons about the redirect in full context.

The queue is keyed by session_id and is intentionally pure in-memory: a
queued steer only makes sense for a run that's still live in this process,
so there's nothing to persist. For "is a run active" and "stop it", see
runstate.py -- that's a separate concern (run lifecycle vs. message
content) and needs to survive a process restart, which this doesn't.
"""

from __future__ import annotations

import threading
from typing import Optional

# Thread-safe per-session state
_lock = threading.RLock()
_STEERING_QUEUE: dict[str, list] = {}   # session_id -> [messages...] (str or multimodal content-block list)


def _q(session_id: str) -> list:
    with _lock:
        if session_id not in _STEERING_QUEUE:
            _STEERING_QUEUE[session_id] = []
        return _STEERING_QUEUE[session_id]


def steer(session_id: str, text) -> None:
    """Queue a steering message for immediate delivery after current tool.

    The message is injected as the next LLM call after the currently-running
    tool finishes. This lets a user correct, redirect, or interrupt the agent
    mid-run without waiting for the current operation to complete.
    """
    _q(session_id).insert(0, text)


def get_steer(session_id: str) -> Optional[str]:
    """Pop and return the next steer message, or None if queue is empty."""
    with _lock:
        q = _STEERING_QUEUE.get(session_id, [])
        if q:
            return q.pop(0)
    return None


def has_queued_steer(session_id: str) -> bool:
    """Return True if there is a queued steer for this session."""
    with _lock:
        return bool(_STEERING_QUEUE.get(session_id, []))


def clear_steering(session_id: str) -> None:
    """Clear the steering queue for a session."""
    with _lock:
        _STEERING_QUEUE.pop(session_id, None)
