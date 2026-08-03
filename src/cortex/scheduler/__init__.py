"""Persistent scheduler — one-shot, recurring, and cron-expression jobs.

Jobs persist to /app/data/schedule.json and survive restarts.
On startup, overdue one-shot jobs are rescheduled, not replayed immediately
(keeping model work out of the startup window).

The agent can create/list/remove jobs via the @tool functions in
cortex.agent.tools (schedule_create, schedule_list, schedule_remove).

A background task ledger tracks all runs (queued → running → terminal)
so the UI can show what the agent did autonomously.
"""

import asyncio
import json
import os
import uuid
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_SCHEDULE_PATH = _DATA_DIR / "schedule.json"
_TASKS_LEDGER_PATH = _DATA_DIR / "tasks_ledger.json"


# ── Schedule persistence ─────────────────────────────────────────────────────

def _load_schedule() -> list[dict]:
    if _SCHEDULE_PATH.exists():
        try:
            return json.loads(_SCHEDULE_PATH.read_text())
        except (json.JSONDecodeError, OSError):
            pass
    return []


def _save_schedule(tasks: list[dict]) -> None:
    _SCHEDULE_PATH.parent.mkdir(parents=True, exist_ok=True)
    _SCHEDULE_PATH.write_text(json.dumps(tasks, indent=2))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_dt(s: str) -> datetime:
    return datetime.fromisoformat(s)


def _parse_duration(s: str) -> timedelta:
    """Parse a duration string like '10m', '1h', '2d', '30s'."""
    s = s.strip().lower()
    units = {"s": 1, "m": 60, "h": 3600, "d": 86400}
    if s[-1] in units:
        return timedelta(seconds=int(s[:-1]) * units[s[-1]])
    # try ISO duration or plain seconds
    try:
        return timedelta(seconds=float(s))
    except ValueError:
        return timedelta(minutes=60)  # safe default


def _cron_match(expr: str, dt: datetime) -> bool:
    """Match a 5-field cron expression (min hour day month dow) against a datetime."""
    fields = expr.strip().split()
    if len(fields) != 5:
        return False

    def _field_match(field: str, value: int, max_val: int) -> bool:
        if field == "*":
            return True
        parts = field.split(",")
        for part in parts:
            if "/" in part:
                base, step = part.split("/")
                start = 0 if base == "*" else int(base)
                step = int(step)
                if value >= start and (value - start) % step == 0:
                    return True
            elif "-" in part:
                lo, hi = part.split("-")
                if int(lo) <= value <= int(hi):
                    return True
            else:
                if int(part) == value:
                    return True
        return False

    return (
        _field_match(fields[0], dt.minute, 59)
        and _field_match(fields[1], dt.hour, 23)
        and _field_match(fields[2], dt.day, 31)
        and _field_match(fields[3], dt.month, 12)
        and _field_match(fields[4], dt.weekday(), 6)  # 0=Monday
    )


# ── Public schedule API ──────────────────────────────────────────────────────

def add_task(task: dict) -> str:
    """Add a scheduled task. Returns the task ID."""
    tasks = _load_schedule()
    task_id = uuid.uuid4().hex[:12]
    task["id"] = task_id
    task["created"] = _now()
    # Convert relative 'at' durations to absolute timestamps at creation time
    if task.get("kind") == "at" and task.get("at"):
        at_val = task["at"]
        if not ("T" in at_val):  # relative duration like '20m'
            try:
                target = datetime.now(timezone.utc) + _parse_duration(at_val)
                task["at"] = target.isoformat()
            except Exception:
                pass
    if "last_run" not in task:
        task["last_run"] = None
    if "disabled" not in task:
        task["disabled"] = False
    tasks.append(task)
    _save_schedule(tasks)
    return task_id


def remove_task(task_id: str) -> bool:
    tasks = _load_schedule()
    before = len(tasks)
    tasks = [t for t in tasks if t.get("id") != task_id]
    _save_schedule(tasks)
    return len(tasks) < before


def pause_task(task_id: str) -> None:
    tasks = _load_schedule()
    for t in tasks:
        if t.get("id") == task_id:
            t["disabled"] = True
    _save_schedule(tasks)


def resume_task(task_id: str) -> None:
    tasks = _load_schedule()
    for t in tasks:
        if t.get("id") == task_id:
            t["disabled"] = False
    _save_schedule(tasks)


def run_now(task_id: str) -> None:
    """Mark a task as needing to run immediately (sets last_run to epoch)."""
    tasks = _load_schedule()
    for t in tasks:
        if t.get("id") == task_id:
            t["last_run"] = "1970-01-01T00:00:00+00:00"
    _save_schedule(tasks)


def get_tasks() -> list[dict]:
    return _load_schedule()


def get_task(task_id: str) -> dict | None:
    for t in _load_schedule():
        if t.get("id") == task_id:
            return t
    return None


# ── Background task ledger ───────────────────────────────────────────────────

def _load_ledger() -> list[dict]:
    if _TASKS_LEDGER_PATH.exists():
        try:
            return json.loads(_TASKS_LEDGER_PATH.read_text())
        except (json.JSONDecodeError, OSError):
            pass
    return []


def _save_ledger(tasks: list[dict]) -> None:
    _TASKS_LEDGER_PATH.parent.mkdir(parents=True, exist_ok=True)
    # keep newest 200 entries
    _TASKS_LEDGER_PATH.write_text(json.dumps(tasks[-200:], indent=2))


def record_task(task: dict) -> None:
    """Record a background task in the ledger."""
    ledger = _load_ledger()
    task.setdefault("id", uuid.uuid4().hex[:12])
    task.setdefault("created", _now())
    ledger.append(task)
    _save_ledger(ledger)


def update_task_status(task_id: str, status: str, **extra) -> None:
    """Update a task's status in the ledger."""
    ledger = _load_ledger()
    for t in ledger:
        if t.get("id") == task_id:
            t["status"] = status
            t["updated"] = _now()
            t.update(extra)
            break
    _save_ledger(ledger)


def get_ledger() -> list[dict]:
    """Return the task ledger, newest first."""
    return list(reversed(_load_ledger()))


def get_active_tasks() -> list[dict]:
    """Return tasks that are queued or running."""
    return [t for t in get_ledger() if t.get("status") in ("queued", "running")]


# ── Heartbeat ────────────────────────────────────────────────────────────────

class Heartbeat:
    """Periodic agent turn in the main session for monitoring.

    Reads instructions from /app/data/HEARTBEAT.md if it exists.
    Disabled by default; enable via config.toml [heartbeat] enabled = true.
    """

    def __init__(self, agent_run_callback, interval_minutes: int = 30, enabled: bool = False):
        self._agent_run = agent_run_callback
        self.interval_minutes = interval_minutes
        self.enabled = enabled
        self.running = False

    async def run(self) -> None:
        self.running = True
        if not self.enabled:
            print(f"[cortex] Heartbeat disabled", file=sys.stderr)
            return
        print(f"[cortex] Heartbeat started (every {self.interval_minutes}m)", file=sys.stderr)
        while self.running:
            try:
                await asyncio.sleep(self.interval_minutes * 60)
                if not self.running:
                    break
                await self._tick()
            except asyncio.CancelledError:
                break
            except Exception as e:
                print(f"[cortex] Heartbeat error: {e}", file=sys.stderr)
                await asyncio.sleep(60)  # back off on error

    async def _tick(self) -> None:
        hb_path = _DATA_DIR / "HEARTBEAT.md"
        prompt = "Heartbeat: check for anything that needs attention."
        if hb_path.exists():
            prompt = f"Heartbeat. Follow these instructions:\n\n{hb_path.read_text()[:2000]}"

        # Run in an isolated session so it doesn't pollute the main chat
        from cortex.memory import create_session
        session_id = create_session("default", "Heartbeat")

        record_task({
            "id": uuid.uuid4().hex[:12],
            "kind": "heartbeat",
            "source": "heartbeat",
            "prompt": prompt[:100],
            "session_id": session_id,
            "status": "queued",
        })
        await self._agent_run({
            "user": "default",
            "text": prompt,
            "mode": "cowork-full",
            "session_id": session_id,
        })


# ── Scheduler ────────────────────────────────────────────────────────────────────

class Scheduler:
    """Async scheduler that checks for due tasks and triggers the agent."""

    def __init__(self, agent_run_callback):
        self._agent_run = agent_run_callback  # async callable(message: dict) -> task_id
        self.running = False
        self._next_cron_check = {}  # task_id -> last_checked_minute

    async def run(self) -> None:
        self.running = True
        # One-shot tasks with a relative 'at' are converted to absolute timestamps
        # at creation time. Overdue ones fire on the first tick.

        sweep_counter = 0
        while self.running:
            try:
                await self._tick()
                # Session retention sweep — every ~10 minutes (20 ticks × 30s)
                sweep_counter += 1
                if sweep_counter % 20 == 0:
                    await self._sweep_old_sessions()
            except Exception as e:
                print(f"[cortex] Scheduler tick error: {e}", file=sys.stderr)
            await asyncio.sleep(30)  # check every 30s

    async def _sweep_old_sessions(self) -> None:
        """Auto-prune sessions older than the configured TTL (default 30 days)."""
        try:
            from cortex.config import load as load_config
            from cortex.memory import list_sessions, delete_session
            config = load_config()
            ttl_days = config.get("sessions", {}).get("retention_days", 30)
            if not ttl_days or ttl_days <= 0:
                return
            cutoff = datetime.now(timezone.utc) - timedelta(days=ttl_days)
            for s in list_sessions("default"):
                updated = s.get("updated", "")
                if not updated:
                    continue
                try:
                    if _parse_dt(updated) < cutoff:
                        delete_session("default", s["id"])
                        print(f"[cortex] Pruned old session {s['id']} ({s.get('title', '?')})", file=sys.stderr)
                except Exception:
                    pass
        except Exception as e:
            print(f"[cortex] Session sweep error: {e}", file=sys.stderr)

    async def _tick(self) -> None:
        tasks = _load_schedule()
        now = datetime.now(timezone.utc)
        updated = []
        any_changed = False

        for task in tasks:
            if task.get("disabled"):
                updated.append(task)
                continue

            kind = task.get("kind", "every")
            should_run = False

            if kind == "at":
                # one-shot: fire when the target time has passed
                target = task.get("at")
                if target and task.get("last_run") is None:
                    try:
                        target_dt = _parse_dt(target)
                        if now >= target_dt:
                            should_run = True
                            task["last_run"] = _now()
                    except Exception:
                        pass
                # one-shot jobs auto-delete after running (handled below after trigger)

            elif kind == "every":
                interval = task.get("interval", task.get("interval_minutes", 60))
                if isinstance(interval, str):
                    interval_td = _parse_duration(interval)
                    interval_s = interval_td.total_seconds()
                else:
                    interval_s = interval * 60
                last = task.get("last_run")
                if last is None:
                    should_run = True
                    task["last_run"] = _now()
                else:
                    elapsed = (now - _parse_dt(last)).total_seconds()
                    if elapsed >= interval_s:
                        should_run = True
                        task["last_run"] = _now()

            elif kind == "cron":
                expr = task.get("cron", "")
                last_key = task.get("id", "") + "::" + now.strftime("%Y-%m-%d %H:%M")
                if self._next_cron_check.get(task.get("id")) == last_key:
                    pass  # already checked this minute
                else:
                    if _cron_match(expr, now):
                        should_run = True
                        task["last_run"] = _now()
                        self._next_cron_check[task.get("id")] = last_key

            if should_run:
                await self._trigger_task(task)
                any_changed = True
                # Auto-delete one-shot jobs after they've fired and been triggered
                if kind == "at" and task.get("auto_delete", True):
                    continue  # skip appending → removes it

            updated.append(task)

        if any_changed or len(updated) != len(tasks):
            _save_schedule(updated)

    async def _trigger_task(self, task: dict) -> None:
        """Trigger the agent with a scheduled task message."""
        session_id = task.get("session_id", "")
        prompt = task.get("prompt", "")
        user = task.get("user", "default")
        mode = task.get("mode", "cowork-full")

        # Record in the task ledger
        task_record = {
            "id": uuid.uuid4().hex[:12],
            "kind": "scheduled",
            "source": task.get("name", "scheduler"),
            "prompt": prompt,
            "session_id": session_id,
            "status": "queued",
            "created": _now(),
        }
        record_task(task_record)

        try:
            update_task_status(task_record["id"], "running")
            await self._agent_run({
                "user": user,
                "text": prompt,
                "mode": mode,
                "session_id": session_id,
                "source": "scheduler",
                "task_id": task_record["id"],
            })
            update_task_status(task_record["id"], "succeeded")
        except Exception as e:
            update_task_status(task_record["id"], "failed", error=str(e))
            print(f"[cortex] Scheduled task failed: {e}", file=sys.stderr)


# Late import to avoid circular deps in type-check
import sys  # noqa: E402