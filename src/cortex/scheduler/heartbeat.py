"""Periodic agent turn for monitoring / unattended operation.

Disabled by default; enable via config.toml:

    [heartbeat]
    enabled = true
    interval_minutes = 30   # default

When enabled, Cortex runs a background agent turn every N minutes using
an isolated session so it never pollutes the main chat. The agent reads
/app/data/HEARTBEAT.md (if it exists) for instructions — that file can
contain anything the agent should check periodically (pending issues,
alerts, scheduled digests, etc.).
"""

from __future__ import annotations

import asyncio
import os
import uuid
from pathlib import Path

from cortex.scheduler.ledger import record_task

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))


class Heartbeat:
    """Periodic background agent turn for monitoring / unattended operation.

    Runs an isolated agent session every `interval_minutes` minutes. The agent
    reads /app/data/HEARTBEAT.md (if it exists) for instructions. Disabled by
    default; enable via config.toml [heartbeat] enabled = true.
    """

    def __init__(self, agent_run_callback, interval_minutes: int = 30, enabled: bool = False):
        """
        Args:
            agent_run_callback: async callable accepting a message dict.
            interval_minutes:   minutes between heartbeat turns (default 30).
            enabled:            whether the heartbeat loop starts at all.
        """
        self._agent_run = agent_run_callback
        self.interval_minutes = interval_minutes
        self.enabled = enabled
        self.running = False

    async def run(self) -> None:
        """Start the heartbeat loop. Returns immediately if not enabled."""
        self.running = True
        if not self.enabled:
            return

        import sys
        print(f"[cortex] Heartbeat started (every {self.interval_minutes}m) -- "
              "runs with full (dangerous) tier access, no session to scope it down",
              file=sys.stderr)

        while self.running:
            try:
                await asyncio.sleep(self.interval_minutes * 60)
                if self.running:
                    await self._tick()
            except asyncio.CancelledError:
                break
            except Exception as e:
                import sys
                print(f"[cortex] Heartbeat error: {e}", file=sys.stderr)
                await asyncio.sleep(60)

    async def _tick(self) -> None:
        """Run one heartbeat turn: build the prompt, create an isolated session,
        record the task, and fire the agent callback."""
        # Build the prompt — default or from HEARTBEAT.md
        hb_path = _DATA_DIR / "HEARTBEAT.md"
        if hb_path.exists():
            prompt = f"Heartbeat. Follow these instructions:\n\n{hb_path.read_text()[:2000]}"
        else:
            prompt = "Heartbeat: check for anything that needs attention."

        # Use an isolated session so the main chat isn't cluttered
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
            # Unattended, no session to inherit a tier from -- see the startup
            # warning above. Hardcoded rather than "basic" for utility
            # (monitoring/alerts that may need to act); real per-tool
            # allow/ask/deny (planned) will let this be scoped down later.
            "mode": "dangerous",
            "session_id": session_id,
        })
