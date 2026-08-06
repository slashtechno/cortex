"""Generalized per-item approval for unsafe (safe=False) tools in ask mode.

The domain-approval flow (kernel's /pending, /approve-domain, /deny-domain)
and the vault-request flow (cortex.vault.requests) each solved this for one
specific capability. This module generalizes the same shape -- request,
show a banner, human approves/denies -- for any other unsafe tool (see
cortex.tools.spec's gate_check, called from _build_tool for every tool with
safe=False).

Approval is per (session, capability) and only meaningful in "ask" mode:
basic mode can't reach unsafe tools at all, and dangerous mode is already
full trust with no per-call friction (see mode.py's tier vocabulary).

Two grant shapes, both surfaced on the same banner:
    - approve_once: covers exactly the next call to that capability, then
      reverts to pending on the call after. For "let me see what this one
      command does before deciding" or per-call-only workflows.
    - approve (session): covers every future call to that capability for
      the rest of the session -- "ask once", not "ask every call". Meant
      for the common "yes, let it use the browser/shell this session" case.
      revoke() undoes this mid-session without needing a new session.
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


def consume_once(session_id: str, capability: str) -> bool:
    """If a one-time grant is queued for this capability, use it up and
    return True. Returns False (and leaves state untouched) otherwise.

    The grant is single-use by construction: the next call after this one
    finds nothing queued and falls back to a fresh pending request, unlike
    approve()'s session-long grant.
    """
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": [], "once": []})
    once = session.setdefault("once", [])
    if capability not in once:
        return False
    once.remove(capability)
    _save(data)
    return True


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


def approve_once(session_id: str, capability: str) -> None:
    """Grant a single-use approval for a capability's next call only.

    Clears any pending request for it (same as approve()) but queues the
    grant in "once" rather than "approved" -- consume_once() removes it
    again the moment it's used, so a second call goes back to pending.
    """
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": [], "once": []})
    once = session.setdefault("once", [])
    if capability not in once:
        once.append(capability)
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
