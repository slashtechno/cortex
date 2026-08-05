"""Steering — interrupt queue for Cortex (pi-inspired).

User messages sent while the agent is mid-run are queued as "steering"
messages and delivered after the current tool finishes, before the next
LLM call. This lets the agent course-correct without waiting for the
current operation to complete.

Steering delivery is "immediate" mode (pi's default): checked after
every tool_end event. The agent's context still contains all prior
messages, so it reasons about the redirect in full context.

Both queues are keyed by session_id so each concurrent session has
independent state.
"""

from __future__ import annotations

import threading
from typing import Optional

# Thread-safe per-session state
_lock = threading.RLock()
_STEERING_QUEUE: dict[str, list[str]] = {}   # session_id -> [messages...]
_STOP_FLAGS: dict[str, bool] = {}             # session_id -> True


def _q(session_id: str) -> list:
    with _lock:
        if session_id not in _STEERING_QUEUE:
            _STEERING_QUEUE[session_id] = []
        return _STEERING_QUEUE[session_id]


def steer(session_id: str, text: str) -> None:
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


def set_stopping(session_id: str) -> None:
    """Set the stop flag for a session — next tool_end check will cancel."""
    with _lock:
        _STOP_FLAGS[session_id] = True


def is_stopping(session_id: str) -> bool:
    """Return True if set_stopping() was called for this session."""
    with _lock:
        return _STOP_FLAGS.get(session_id, False)


def clear_stopping(session_id: str) -> None:
    """Clear the stop flag (e.g. after a cancelled run completes)."""
    with _lock:
        _STOP_FLAGS.pop(session_id, None)


def clear_steering(session_id: str) -> None:
    """Clear the steering queue and stop flag for a session."""
    with _lock:
        _STEERING_QUEUE.pop(session_id, None)
        _STOP_FLAGS.pop(session_id, None)
