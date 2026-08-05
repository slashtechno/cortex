"""Per-session tier state for the UI and proxy sync.

Holds each session's tier (basic / ask / dangerous), keyed by session id.
Persisted to JSON so it survives container restarts. Mirrors kernel's own
per-session egress_state.py: same "missing session -> most restrictive
tier" fail-safe default, kept as two independent stores rather than one
shared one deliberately -- kernel's copy is the trust-sensitive one (it
gates real network egress), cortex's copy only decides which tools to
offer/display and is re-synced to kernel on every change via /chat/mode.

The agent reads this to decide which tools to expose; the web UI reads it to
show the mode pill; chat/mode writes it and syncs the egress proxy.
"""

import json
import os
from pathlib import Path

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_MODE_PATH = _DATA_DIR / "mode.json"

_VALID_TIERS = ("basic", "ask", "dangerous")

_sessions: dict[str, str] = {}
_loaded = False


def _load() -> None:
    """Load persisted per-session tiers from disk (once on first access)."""
    global _sessions, _loaded
    if _loaded:
        return
    _loaded = True
    if _MODE_PATH.exists():
        try:
            data = json.loads(_MODE_PATH.read_text())
            sessions = data.get("sessions", {})
            if isinstance(sessions, dict):
                _sessions = sessions
        except (json.JSONDecodeError, OSError):
            pass


def _save() -> None:
    """Persist per-session tiers to disk."""
    _DATA_DIR.mkdir(parents=True, exist_ok=True)
    _MODE_PATH.write_text(json.dumps({"sessions": _sessions}, indent=2))


def set_mode(session_id: str, tier: str) -> None:
    """Set a session's tier and persist to disk.

    Args:
        session_id: The session to update.
        tier: One of "basic", "ask", or "dangerous".
    """
    _load()
    _sessions[session_id] = tier
    _save()


def get_mode(session_id: str = "default") -> str:
    """Return a session's tier (basic / ask / dangerous).

    Fails safe by construction: a session with no stored tier, or one whose
    stored value isn't an exact match on the three valid tier strings --
    corrupt JSON, or (critically) a pre-rename value like the old
    "chat"/"cowork-full" from before this vocabulary or this per-session
    schema existed -- returns "basic". A value that used to mean "full
    access" and silently stops matching after a rename or reshape must
    degrade to the safe default, never the permissive one.

    Args:
        session_id: The session to look up (default: "default").

    Returns:
        One of "basic", "ask", or "dangerous".
    """
    _load()
    tier = _sessions.get(session_id, "basic")
    return tier if tier in _VALID_TIERS else "basic"
