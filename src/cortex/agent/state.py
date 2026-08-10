"""SSE event-queue globals and the checkpointer singleton.

Split out of the old flat agent/__init__.py (Phase 3 of the maintainability
refactor, see claude-plans/vectorized-purring-turtle.md). Every caller —
including web/routes/chat/send.py — must keep going through these accessor
functions, never the raw module attributes.
"""

import asyncio

from cortex.agent.checkpointer import JsonCheckpointer

# ── SSE Event Bus ──────────────────────────────────────────────────────────────
# In-memory queues for streaming agent events to the UI via SSE.
_event_queues: dict[str, asyncio.Queue] = {}


def get_event_queue(session_id: str) -> asyncio.Queue:
    """Get or create an SSE event queue for a session.

    Each run gets its own queue (keyed by stream_id, not session_id) so
    concurrent runs on the same session produce independent SSE streams.
    """
    if session_id not in _event_queues:
        _event_queues[session_id] = asyncio.Queue()
    return _event_queues[session_id]


def remove_event_queue(session_id: str) -> None:
    """Remove the SSE event queue for a session.

    Called from chat_stream's finally block so queues don't accumulate
    on long-running servers.
    """
    _event_queues.pop(session_id, None)


def has_event_queue(stream_id: str) -> bool:
    """Check whether an SSE event queue exists for the given stream_id.

    Used by chat_page to detect an in-progress agent run and render a
    reconnecting SSE div on page reload.
    """
    return stream_id in _event_queues


# Singleton checkpointer (file-backed, shared across runs)
_checkpointer: JsonCheckpointer | None = None


def get_checkpointer() -> JsonCheckpointer:
    """Return the shared file-backed checkpointer singleton.

    Created once and reused across all sessions/runs so LangGraph state
    (checkpoints, pending writes) is consistent within one process.
    """
    global _checkpointer
    if _checkpointer is None:
        _checkpointer = JsonCheckpointer()
    return _checkpointer
