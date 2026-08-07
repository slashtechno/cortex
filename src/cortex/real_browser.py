"""Per-session opt-in flag: does this session's browser tools drive the
user's real, logged-in Chromium-based browser (via CDP-attach) instead of
the isolated sandboxed Chromium agent-browser normally launches?

Explicit and per-session on purpose -- never auto-detected from whether a
CDP endpoint happens to be reachable. Read by cortex.browser.session (which
endpoint to connect to) and cortex.tools.spec's risk-gate (the sandboxed
browser is never risk-checked; the real one always is, in every mode --
see risk_check()'s docstring for why).

Same persisted-dict-keyed-by-session-id shape as cortex.mode, kept as its
own small store rather than folded into mode.py since it's an orthogonal
axis -- a session's tier (basic/ask/dangerous) and whether its browser is
real are independent choices.
"""

import json
import os
from pathlib import Path

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_PATH = _DATA_DIR / "real_browser.json"

_sessions: dict[str, bool] = {}
_loaded = False


def _load() -> None:
    global _sessions, _loaded
    if _loaded:
        return
    _loaded = True
    if _PATH.exists():
        try:
            data = json.loads(_PATH.read_text())
            sessions = data.get("sessions", {})
            if isinstance(sessions, dict):
                _sessions = {k: bool(v) for k, v in sessions.items()}
        except (json.JSONDecodeError, OSError):
            pass


def _save() -> None:
    _DATA_DIR.mkdir(parents=True, exist_ok=True)
    _PATH.write_text(json.dumps({"sessions": _sessions}, indent=2))


def is_real(session_id: str) -> bool:
    """Fails safe: an unknown session defaults to False (isolated
    sandboxed browser), never True."""
    _load()
    return _sessions.get(session_id, False)


def set_real(session_id: str, real: bool) -> None:
    _load()
    if real:
        _sessions[session_id] = True
    else:
        _sessions.pop(session_id, None)
    _save()
