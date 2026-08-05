"""Task ledger — records autonomous runs (scheduled, heartbeat, background).

This is a separate module because the ledger is conceptually distinct from
scheduling: the ledger records *what happened*, the scheduler decides *what
runs next*. Both Heartbeat and Scheduler write to it; the /tasks UI reads it.

Only autonomous runs go in here — ordinary interactive chat messages do NOT.
"""

from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path

_LEDGER_PATH = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data")) / "tasks_ledger.json"


def _now() -> str:
    """Return the current UTC time as an ISO 8601 string."""
    return datetime.now(timezone.utc).isoformat()


def _load() -> list[dict]:
    """Load the task ledger from disk. Returns an empty list if the file doesn't exist or is corrupt."""
    if _LEDGER_PATH.exists():
        try:
            return json.loads(_LEDGER_PATH.read_text())
        except (json.JSONDecodeError, OSError):
            pass
    return []


def _save(tasks: list[dict]) -> None:
    """Persist the task ledger to disk, keeping only the newest 200 entries."""
    # Keep newest 200 entries to avoid unbounded growth
    _LEDGER_PATH.parent.mkdir(parents=True, exist_ok=True)
    _LEDGER_PATH.write_text(json.dumps(tasks[-200:], indent=2))


def record_task(task: dict) -> None:
    """Add a task entry to the ledger (queued → running → succeeded/failed)."""
    ledger = _load()
    task.setdefault("id", uuid.uuid4().hex[:12])
    task.setdefault("created", _now())
    ledger.append(task)
    _save(ledger)


def update_task_status(task_id: str, status: str, **extra) -> None:
    """Update a task's status and optional extra fields. No-ops if not found."""
    ledger = _load()
    for t in ledger:
        if t.get("id") == task_id:
            t["status"] = status
            t["updated"] = _now()
            t.update(extra)
            break
    _save(ledger)


def get_ledger() -> list[dict]:
    """Return the task ledger, newest first."""
    return list(reversed(_load()))


def get_active_tasks() -> list[dict]:
    """Return tasks that are queued or running."""
    return [t for t in get_ledger() if t.get("status") in ("queued", "running")]
