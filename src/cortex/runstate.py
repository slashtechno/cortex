"""Run-state — durable "is this session's agent currently running" tracking.

Replaces two things that used to be pure in-memory dicts with no way to
recover from a process restart: agent/__init__.py's broken
`has_running_agent()` (which checked `stream_id.startswith(session_id)` even
though stream_id is an unrelated random hex) and steering.py's `_STOP_FLAGS`.

Mirrors mode.py's pattern: an in-memory dict for the fast path, a JSON file
per user for durability. The stop signal itself (an asyncio.Event) can't be
persisted -- it only means something to the process that's actually running
the agent -- but the *fact* that a run was in progress can, and that's what
lets reconcile_orphaned_runs() notice a run that died with the process
instead of leaving it stuck forever with no error, no "done", nothing.
"""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
from typing import Optional

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))

# In-memory fast path: session_id -> asyncio.Event (set() = stop requested).
# Only meaningful within the process that's actually running the agent.
_stop_events: dict[str, asyncio.Event] = {}


def _running_path(user: str) -> Path:
    return _DATA_DIR / "memory" / "sessions" / user / "running.json"


def _load(user: str) -> dict:
    path = _running_path(user)
    if path.exists():
        try:
            return json.loads(path.read_text())
        except (json.JSONDecodeError, OSError):
            pass
    return {}


def _save(user: str, running: dict) -> None:
    path = _running_path(user)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(running, indent=2))


def start_run(user: str, session_id: str, stream_id: str) -> asyncio.Event:
    """Mark a session as running and return its stop signal.

    Call once at the start of a run. The returned Event is set() by
    request_stop() and should be raced against the run's actual work so a
    stop can interrupt at any point, not just at a tool boundary.
    """
    running = _load(user)
    running[session_id] = {"stream_id": stream_id}
    _save(user, running)

    event = asyncio.Event()
    _stop_events[session_id] = event
    return event


def end_run(user: str, session_id: str) -> None:
    """Clear a session's running marker. Call from the run's finally block."""
    running = _load(user)
    if running.pop(session_id, None) is not None:
        _save(user, running)
    _stop_events.pop(session_id, None)


def get_running_stream(user: str, session_id: str) -> Optional[str]:
    """Return the active stream_id for a session, or None if not running."""
    return _load(user).get(session_id, {}).get("stream_id")


def request_stop(session_id: str) -> None:
    """Signal the running agent for this session to stop, if any.

    A no-op if no run is currently tracked for this session in this process
    (e.g. it already finished) -- there's nothing to interrupt.
    """
    event = _stop_events.get(session_id)
    if event is not None:
        event.set()


def reconcile_orphaned_runs() -> list[str]:
    """Clear every running-marker left over from a previous process.

    Call once at startup, before serving requests. A fresh process can't
    have any live runs yet, so every marker found here belonged to a run
    that died with the previous process (crash, redeploy, the machine
    sleeping) without reaching its own finally block. Each one gets a real
    error event appended to its session log and its ledger task (if any)
    marked failed, so the UI shows what happened instead of looking stuck
    forever.

    Returns the list of "user:session_id" strings that were reconciled.
    """
    from datetime import datetime, timezone
    from cortex.memory import append_session_event
    from cortex.scheduler.ledger import update_task_status

    affected = []
    sessions_root = _DATA_DIR / "memory" / "sessions"
    if not sessions_root.exists():
        return affected

    for user_dir in sessions_root.iterdir():
        if not user_dir.is_dir():
            continue
        user = user_dir.name
        running = _load(user)
        if not running:
            continue
        for session_id, info in running.items():
            append_session_event(user, session_id, {
                "role": "error",
                "content": "Agent run interrupted — server restarted",
                "ts": datetime.now(timezone.utc).isoformat(),
            })
            stream_id = info.get("stream_id")
            if stream_id:
                update_task_status(stream_id, "failed",
                                    error="interrupted by restart")
            affected.append(f"{user}:{session_id}")
        _save(user, {})

    return affected
