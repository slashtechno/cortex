"""Tier state for the UI and proxy sync.

Holds the current tier (basic / ask / dangerous). Persisted to JSON so it
survives container restarts.

The agent reads this to decide which tools to expose; the web UI reads it to
show the mode pill; chat/mode writes it and syncs the egress proxy.
"""

import json
import os
from pathlib import Path

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_MODE_PATH = _DATA_DIR / "mode.json"

_VALID_TIERS = ("basic", "ask", "dangerous")

_tier = "basic"
_loaded = False


def _load() -> None:
    """Load persisted tier from disk (once on first access)."""
    global _tier, _loaded
    if _loaded:
        return
    _loaded = True
    if _MODE_PATH.exists():
        try:
            data = json.loads(_MODE_PATH.read_text())
            _tier = data.get("tier", "basic")
        except (json.JSONDecodeError, OSError):
            pass


def _save() -> None:
    """Persist tier to disk."""
    _DATA_DIR.mkdir(parents=True, exist_ok=True)
    _MODE_PATH.write_text(json.dumps({"tier": _tier}, indent=2))


def set_mode(tier: str) -> None:
    global _tier
    _load()
    _tier = tier
    _save()


def get_mode() -> str:
    """Return the current tier (basic / ask / dangerous).

    Fails safe by construction: anything that isn't an exact match on one of
    the three valid tier strings -- unset, corrupt JSON, or (critically) a
    pre-rename value like the old "chat"/"cowork-full" still sitting in
    mode.json from before this vocabulary existed -- returns "basic". A
    value that used to mean "full access" and silently stops matching after
    a rename must degrade to the safe default, never the permissive one.
    """
    _load()
    return _tier if _tier in _VALID_TIERS else "basic"