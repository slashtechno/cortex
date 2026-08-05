"""Per-session domain-allowlist state for the egress CONNECT proxy. Kept in
a plain JSON file under /tmp in the kernel container -- not on the shared
data volume, so it's naturally invisible to cortex/workspace_exec, though
nothing here is sensitive (host names, not secrets)."""

from __future__ import annotations

import json
from pathlib import Path

_STATE_FILE = Path("/tmp/kernel-egress-state.json")

DEFAULT_ALLOWLIST = [
    "ollama.com", "api.ollama.com", "api.deepseek.com", "mcp.exa.ai", "mcp.deepwiki.com",
    "cdn.jsdelivr.net", "esm.sh", "unpkg.com",
    "pypi.org", "files.pythonhosted.org",
]


def _match_host(hostname: str, pattern: str) -> bool:
    """Match a hostname against an allowlist pattern.

    Supports exact matches and wildcard prefixes (*.example.com).
    """
    if pattern.startswith("*."):
        base = pattern[1:]
        return hostname == base or hostname.endswith("." + base)
    return hostname == pattern


def load_state() -> dict:
    """Load the per-session egress state from /tmp.

    Returns an empty dict if the file doesn't exist or is corrupt.
    """
    if _STATE_FILE.exists():
        try:
            return json.loads(_STATE_FILE.read_text())
        except Exception:
            pass
    return {}


def save_state(state: dict) -> None:
    """Persist the per-session egress state to /tmp.

    Best-effort: failures are silently ignored since the state is
    non-critical (host names, not secrets).
    """
    try:
        _STATE_FILE.write_text(json.dumps(state, indent=2))
    except Exception:
        pass


def is_allowed(session_id: str, hostname: str, mode: str) -> bool:
    """Check whether a hostname is allowed for a given session and mode.

    In basic mode: only DEFAULT_ALLOWLIST entries are permitted.
    In dangerous mode: all hosts are permitted.
    In ask mode: DEFAULT_ALLOWLIST + session-approved domains.
    Any unrecognized mode value degrades to the ask policy (never dangerous).
    """
    state = load_state()
    session = state.get(session_id, {"mode": "basic", "domains": [], "pending": []})
    active_mode = mode or session.get("mode", "basic")
    if active_mode == "basic":
        return any(_match_host(hostname, p) for p in DEFAULT_ALLOWLIST)
    if active_mode == "dangerous":
        return True
    # Anything else (including "ask", and any unrecognized/stale value) gets
    # the intermediate policy -- default allowlist + this session's
    # user-approved domains. Never the "dangerous" branch by default.
    domains = session.get("domains", [])
    return any(_match_host(hostname, p) for p in DEFAULT_ALLOWLIST + domains)


def is_pending(session_id: str, hostname: str, mode: str) -> bool:
    """Check whether a hostname is pending user approval for a session.

    Only meaningful in ask mode; returns False for all other modes.
    """
    if mode != "ask":
        return False
    state = load_state()
    session = state.get(session_id, {"pending": []})
    return hostname in session.get("pending", [])
