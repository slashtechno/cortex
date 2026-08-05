"""Generalized per-item ask-once approval for ask-tier tools.

The domain-approval flow (kernel's /pending, /approve-domain, /deny-domain)
and the vault-request flow (cortex.vault.requests) each solved this for one
specific capability. This module generalizes the same shape -- request once,
show a banner, human approves/denies, remembered for the session -- for any
other ask-tier tool that takes a real-world action without one of those two
existing gates (currently: the browser tools).

Approval is per (session, capability) and only meaningful in the "ask" tier:
basic tier can't reach ask-tier tools at all, and dangerous tier is already
full trust with no per-item friction (see mode.py's tier vocabulary). Once
approved, a capability stays approved for the rest of that session -- "ask
once", not "ask every call" -- mirroring how approving a domain covers every
future request to it, not just the one that triggered the banner.
"""

from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_PATH = _DATA_DIR / "approvals.json"


def _load() -> dict:
    """Load per-session approval state from disk.

    Returns:
        {session_id: {"approved": [capability, ...], "pending": [{"id", "capability", "detail", "requested_at"}, ...]}},
        or an empty dict if the file doesn't exist or is corrupt.
    """
    if not _PATH.exists():
        return {}
    try:
        return json.loads(_PATH.read_text())
    except Exception:
        return {}


def _save(data: dict) -> None:
    _PATH.parent.mkdir(parents=True, exist_ok=True)
    _PATH.write_text(json.dumps(data, indent=2))


def is_approved(session_id: str, capability: str) -> bool:
    """Return whether this session has already approved this capability."""
    data = _load()
    return capability in data.get(session_id, {}).get("approved", [])


def request(session_id: str, capability: str, detail: str = "") -> str:
    """Queue a one-time approval request for a capability.

    Returns the pending request's id, or "" if the capability is already
    approved (nothing to ask). Calling this again while a request for the
    same capability is already pending returns the existing id rather than
    duplicating the banner entry.
    """
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": []})
    if capability in session["approved"]:
        return ""
    for p in session["pending"]:
        if p["capability"] == capability:
            return p["id"]
    req_id = uuid.uuid4().hex[:12]
    session["pending"].append({
        "id": req_id,
        "capability": capability,
        "detail": detail,
        "requested_at": time.time(),
    })
    _save(data)
    return req_id


def list_pending(session_id: str) -> list[dict]:
    """Return this session's pending approval requests."""
    data = _load()
    return list(data.get(session_id, {}).get("pending", []))


def approve(session_id: str, capability: str) -> None:
    """Approve a capability for the rest of this session.

    Clears any pending request(s) for it and adds it to the approved set.
    """
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": []})
    if capability not in session["approved"]:
        session["approved"].append(capability)
    session["pending"] = [p for p in session["pending"] if p["capability"] != capability]
    _save(data)


def deny(session_id: str, capability: str) -> None:
    """Deny a capability -- clears the pending request without approving it."""
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": []})
    session["pending"] = [p for p in session["pending"] if p["capability"] != capability]
    _save(data)


def list_approved(session_id: str) -> list[str]:
    """Return this session's currently approved capabilities."""
    data = _load()
    return list(data.get(session_id, {}).get("approved", []))


def revoke(session_id: str, capability: str) -> None:
    """Revoke a previously approved capability mid-session.

    The next call to that capability's tool sees is_approved() go back to
    False and re-queues a fresh approval request via request() -- same as
    if it had never been approved. Does not touch "pending" -- a request
    already awaiting approval is independent of a separate approved grant.
    """
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": []})
    session["approved"] = [c for c in session["approved"] if c != capability]
    _save(data)
