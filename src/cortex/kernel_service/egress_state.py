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
    if pattern.startswith("*."):
        base = pattern[1:]
        return hostname == base or hostname.endswith("." + base)
    return hostname == pattern


def load_state() -> dict:
    if _STATE_FILE.exists():
        try:
            return json.loads(_STATE_FILE.read_text())
        except Exception:
            pass
    return {}


def save_state(state: dict) -> None:
    try:
        _STATE_FILE.write_text(json.dumps(state, indent=2))
    except Exception:
        pass


def is_allowed(session_id: str, hostname: str, mode: str) -> bool:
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
    if mode != "ask":
        return False
    state = load_state()
    session = state.get(session_id, {"pending": []})
    return hostname in session.get("pending", [])
