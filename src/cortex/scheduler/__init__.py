"""Persistent scheduler — one-shot, recurring, and cron-expression jobs.

Jobs persist to `data/schedule.json` and survive restarts.
On startup, overdue one-shot jobs are rescheduled, not replayed immediately
(keeping model work out of the startup window).

The agent manages jobs via cortex.agent.tools:
    schedule_create  — add a job
    schedule_list    — list all jobs
    schedule_remove  — remove a job

Task runs are tracked in the ledger (scheduler/ledger.py) so the /tasks
UI can show what the agent did autonomously.
"""

from __future__ import annotations

import asyncio
import json
import os
import uuid
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from cortex.scheduler.ledger import record_task, update_task_status

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_SCHEDULE_PATH = _DATA_DIR / "schedule.json"


# ── Persistence ───────────────────────────────────────────────────────────────

def _load() -> list[dict]:
    """Load the schedule from disk. Returns an empty list if the file doesn't exist or is corrupt."""
    if _SCHEDULE_PATH.exists():
        try:
            return json.loads(_SCHEDULE_PATH.read_text())
        except (json.JSONDecodeError, OSError):
            pass
    return []


def _save(tasks: list[dict]) -> None:
    """Persist the schedule to disk."""
    _SCHEDULE_PATH.parent.mkdir(parents=True, exist_ok=True)
    _SCHEDULE_PATH.write_text(json.dumps(tasks, indent=2))


def _now() -> str:
    """Return the current UTC time as an ISO 8601 string."""
    return datetime.now(timezone.utc).isoformat()


def _parse_dt(s: str) -> datetime:
    """Parse an ISO 8601 string into a datetime."""
    return datetime.fromisoformat(s)


def _parse_duration(s: str) -> timedelta:
    """Parse '10m', '1h', '2d', '30s' → timedelta."""
    s = s.strip().lower()
    units = {"s": 1, "m": 60, "h": 3600, "d": 86400}
    if s[-1] in units:
        return timedelta(seconds=int(s[:-1]) * units[s[-1]])
    try:
        return timedelta(seconds=float(s))
    except ValueError:
        return timedelta(hours=1)


def _cron_match(expr: str, dt: datetime) -> bool:
    """Match a 5-field cron expression (min hour day month dow) against a datetime."""
    fields = expr.strip().split()
    if len(fields) != 5:
        return False

    def _field(field: str, value: int, max_val: int) -> bool:
        if field == "*":
            return True
        for part in field.split(","):
            if "/" in part:
                base, step = part.split("/")
                start = 0 if base == "*" else int(base)
                if value >= start and (value - start) % int(step) == 0:
                    return True
            elif "-" in part:
                lo, hi = part.split("-")
                if int(lo) <= value <= int(hi):
                    return True
            elif int(part) == value:
                return True
        return False

    return (
        _field(fields[0], dt.minute, 59)
        and _field(fields[1], dt.hour, 23)
        and _field(fields[2], dt.day, 31)
        and _field(fields[3], dt.month, 12)
        and _field(fields[4], dt.weekday(), 6)
    )


# ── Public schedule API ──────────────────────────────────────────────────────

def add_task(task: dict) -> str:
    """Add a scheduled job. Returns the new task ID."""
    tasks = _load()
    task["id"] = uuid.uuid4().hex[:12]
    task["created"] = _now()

    # Convert relative durations ('20m') to absolute timestamps at creation time
    if task.get("kind") == "at" and task.get("at"):
        at_val = task["at"]
        if "T" not in at_val:  # not an ISO datetime — treat as relative
            try:
                task["at"] = (datetime.now(timezone.utc) + _parse_duration(at_val)).isoformat()
            except Exception:
                pass

    task.setdefault("last_run", None)
    task.setdefault("disabled", False)
    tasks.append(task)
    _save(tasks)
    return task["id"]


def remove_task(task_id: str) -> bool:
    """Remove a scheduled job by ID. Returns True if found."""
    tasks = _load()
    before = len(tasks)
    tasks = [t for t in tasks if t.get("id") != task_id]
    _save(tasks)
    return len(tasks) < before


def pause_task(task_id: str) -> None:
    """Disable a scheduled task so it won't fire until resumed."""
    for t in _load():
        if t.get("id") == task_id:
            t["disabled"] = True
    _save(_load())


def resume_task(task_id: str) -> None:
    """Re-enable a previously paused task."""
    for t in _load():
        if t.get("id") == task_id:
            t["disabled"] = False
    _save(_load())


def run_now(task_id: str) -> None:
    """Force a job to run on the next tick (sets last_run to epoch)."""
    for t in _load():
        if t.get("id") == task_id:
            t["last_run"] = "1970-01-01T00:00:00+00:00"
    _save(_load())


def get_tasks() -> list[dict]:
    """Return all scheduled tasks (active and paused)."""
    return _load()


def get_task(task_id: str) -> dict | None:
    """Return a single task by ID, or None if not found."""
    for t in _load():
        if t.get("id") == task_id:
            return t
    return None


# ── Scheduler ─────────────────────────────────────────────────────────────────

class Scheduler:
    """Async scheduler — checks for due jobs every 30 seconds.

    Supports three job kinds:
        at:     one-shot at an absolute ISO timestamp
        every:  recurring interval (minutes or duration string)
        cron:   5-field cron expression

    Also prunes old sessions every ~10 minutes (see _sweep_old_sessions).
    """

    def __init__(self, agent_run_callback):
        """agent_run_callback is called with a message dict for each due job."""
        self._agent_run = agent_run_callback
        self.running = False
        self._cron_last: dict[str, str] = {}  # task_id -> "Y-m-d H:M"

    async def run(self) -> None:
        self.running = True
        sweep = 0
        while self.running:
            try:
                await self._tick()
                sweep += 1
                if sweep % 20 == 0:          # every ~10 minutes
                    await self._sweep_old_sessions()
            except Exception as e:
                print(f"[cortex] Scheduler tick error: {e}", file=sys.stderr)
            await asyncio.sleep(30)

    async def _sweep_old_sessions(self) -> None:
        """Auto-prune sessions older than retention_days (default 30)."""
        try:
            from cortex.config import load as load_config
            from cortex.memory import list_sessions, delete_session
            cfg = load_config()
            ttl = cfg.get("sessions", {}).get("retention_days", 30)
            if not ttl or ttl <= 0:
                return
            cutoff = datetime.now(timezone.utc) - timedelta(days=ttl)
            # "user", not "default" -- this app has no multi-user support,
            # the one real authenticated user is always literally "user"
            # (see web/routes/deps.py's get_user()). This loop has no agent
            # turn active to read cortex.tools.spec.get_current_user() from,
            # so unlike the tool-call sites, it needs the literal directly.
            # Was "default" before, which meant retention_days pruning had
            # silently never applied to any real chat session.
            for s in list_sessions("user"):
                try:
                    updated = s.get("updated", "")
                    if updated and _parse_dt(updated) < cutoff:
                        delete_session("user", s["id"])
                        print(f"[cortex] Pruned session {s['id']}", file=sys.stderr)
                except Exception:
                    pass
        except Exception as e:
            print(f"[cortex] Session sweep error: {e}", file=sys.stderr)

    async def _tick(self) -> None:
        """Check all tasks and fire any that are due."""
        tasks = _load()
        now = datetime.now(timezone.utc)
        updated = []
        changed = False

        for task in tasks:
            if task.get("disabled"):
                updated.append(task)
                continue

            kind = task.get("kind", "every")
            should_run = False

            if kind == "at":
                target = task.get("at")
                if target and task.get("last_run") is None:
                    try:
                        if now >= _parse_dt(target):
                            should_run = True
                            task["last_run"] = _now()
                    except Exception:
                        pass

            elif kind == "every":
                interval_s = task.get("interval", task.get("interval_minutes", 60))
                if isinstance(interval_s, str):
                    interval_s = _parse_duration(interval_s).total_seconds()
                else:
                    interval_s = float(interval_s) * 60

                last = task.get("last_run")
                if last is None:
                    should_run = True
                    task["last_run"] = _now()
                elif (now - _parse_dt(last)).total_seconds() >= interval_s:
                    should_run = True
                    task["last_run"] = _now()

            elif kind == "cron":
                expr = task.get("cron", "")
                last_key = f"{task['id']}::{now.strftime('%Y-%m-%d %H:%M')}"
                if self._cron_last.get(task["id"]) != last_key and _cron_match(expr, now):
                    should_run = True
                    task["last_run"] = _now()
                    self._cron_last[task["id"]] = last_key

            if should_run:
                await self._trigger(task)
                changed = True
                if kind == "at" and task.get("auto_delete", True):
                    continue  # skip → removes one-shot job after firing

            updated.append(task)

        if changed or len(updated) != len(tasks):
            _save(updated)

    async def _trigger(self, task: dict) -> None:
        """Fire a single task: record it in the ledger and call the agent run callback."""
        session_id = task.get("session_id", "")
        prompt = task.get("prompt", "")
        # "user" fallback, not "default" -- see _sweep_old_sessions above for
        # why "default" is the wrong bucket for any real chat-visible data.
        # Only hit for legacy task records saved before schedule_create and
        # /schedule/add started storing the real user correctly.
        user = task.get("user", "user")
        # schedule_create always sets mode explicitly, frozen from the
        # calling session's own tier at creation time (see agent/tools.py's
        # _schedule_create); this fallback is only for anomalous/legacy task
        # records with no mode field at all, and fails safe (most
        # restrictive) rather than silently inheriting a permissive default.
        mode = task.get("mode", "basic")

        record = {
            "id": uuid.uuid4().hex[:12],
            "kind": "scheduled",
            "source": task.get("name", "scheduler"),
            "prompt": prompt[:100],
            "session_id": session_id,
            "status": "queued",
        }
        record_task(record)

        try:
            update_task_status(record["id"], "running")
            await self._agent_run({
                "user": user, "text": prompt, "mode": mode,
                "session_id": session_id, "source": "scheduler",
            })
            update_task_status(record["id"], "succeeded")
        except Exception as e:
            update_task_status(record["id"], "failed", error=str(e))
            print(f"[cortex] Scheduled task failed: {e}", file=sys.stderr)
