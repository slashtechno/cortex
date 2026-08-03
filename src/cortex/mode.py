"""Access/egress mode state for the UI and proxy sync.

Holds the current access mode (chat / cowork-ask / cowork-full).
Persisted to JSON so it survives container restarts.

The agent reads this to decide which tools to expose; the web UI reads it to
show the mode pill; chat/mode writes it and syncs the egress proxy.
"""

import json
import os
from pathlib import Path

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_MODE_PATH = _DATA_DIR / "mode.json"

_access_mode = "chat"
_egress_mode = "chat"
_loaded = False


def _load() -> None:
    """Load persisted mode state from disk (once on first access)."""
    global _access_mode, _egress_mode, _loaded
    if _loaded:
        return
    _loaded = True
    if _MODE_PATH.exists():
        try:
            data = json.loads(_MODE_PATH.read_text())
            _access_mode = data.get("access", "chat")
            _egress_mode = data.get("egress", "chat")
        except (json.JSONDecodeError, OSError):
            pass


def _save() -> None:
    """Persist mode state to disk."""
    _DATA_DIR.mkdir(parents=True, exist_ok=True)
    _MODE_PATH.write_text(json.dumps({
        "access": _access_mode,
        "egress": _egress_mode,
    }, indent=2))


def set_mode(access: str, egress: str | None = None) -> None:
    global _access_mode, _egress_mode
    _load()
    _access_mode = access
    if egress is not None:
        _egress_mode = egress
    _save()


def get_access_mode() -> str:
    _load()
    return _access_mode


def get_egress_mode() -> str:
    _load()
    return _egress_mode


def get_mode() -> str:
    """Return the combined mode string used by the agent (chat / cowork-ask / cowork-full)."""
    _load()
    if _access_mode == "chat":
        return "chat"
    if _egress_mode == "ask":
        return "cowork-ask"
    return "cowork-full"