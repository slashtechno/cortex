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
    - approve_once: covers exactly the one pending call the human clicked
      "Allow once" on -- bound to that call's exact (capability, detail)
      pair, not just the capability. If a replayed turn reissues a
      *different* call under the same capability (different args), the
      grant does not match and the new call goes back to pending instead of
      silently running on someone else's approval. This matters because
      approval resumes by replaying the whole turn (see chat.py's
      _resume_if_blocked_html), not by resuming execution at the exact
      paused call -- the model is free to reformulate the call on replay,
      and a capability-only grant would have approved whatever it came up
      with instead of what the human actually saw.
    - approve (session): covers every future call to that capability for
      the rest of the session -- "ask once", not "ask every call". Meant
      for the common "yes, let it use the browser/shell this session" case.
      revoke() undoes this mid-session without needing a new session. This
      one is intentionally capability-scoped, not call-scoped -- it's a
      broader trust grant by design.
"""

from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_PATH = _DATA_DIR / "approvals.json"

# A one-time grant the model never comes back to redeem (e.g. it changed its
# mind, or the replayed call came out differently) would otherwise sit in
# "once" forever as an unused standing grant for that exact call. Pruned
# lazily on the next consume_once() for the session, not via a background
# sweep -- cheap and sufficient since nothing reads "once" outside that path.
_ONCE_TTL_SECONDS = 30 * 60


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


def consume_once(session_id: str, capability: str, detail: str = "") -> bool:
    """If a one-time grant is queued for this exact (capability, detail)
    call, use it up and return True. Returns False (and leaves state
    untouched) otherwise -- including when a grant exists for the same
    capability but different detail, which sends a reformulated replay call
    back to pending rather than letting it ride on someone else's approval.

    The grant is single-use by construction: the next call after this one
    finds nothing queued and falls back to a fresh pending request, unlike
    approve()'s session-long grant. Also prunes any grant in this session
    older than _ONCE_TTL_SECONDS that was never redeemed, so a call the
    model never retried doesn't sit around as a live standing grant.
    """
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": [], "once": []})
    once = session.setdefault("once", [])
    now = time.time()
    fresh = [g for g in once if now - g.get("granted_at", now) < _ONCE_TTL_SECONDS]
    pruned = len(fresh) != len(once)
    once[:] = fresh
    for i, grant in enumerate(once):
        if grant["capability"] == capability and grant["detail"] == detail:
            once.pop(i)
            _save(data)
            return True
    if pruned:
        _save(data)
    return False


def request(session_id: str, capability: str, detail: str = "", note: str = "") -> str:
    """Queue a one-time approval request for a capability.

    `detail` is the exact call (see cortex.tools.spec.format_call) and is
    the match key once-grants bind to -- consume_once()/approve_once() key
    off (capability, detail) exactly, so it must stay identical to what
    gate_check()/risk_check() will pass on the next attempt. `note` is
    purely for display (e.g. risk_check's classifier reason) and is never
    matched against -- it must NOT be folded into `detail`, or a grant
    approved against "detail+note" would never match a later call that only
    ever passes the bare `detail`.

    Returns the pending request's id, or "" if the capability is already
    approved (nothing to ask). Calling this again for the same (capability,
    detail) pair while it's already pending returns the existing id rather
    than duplicating the banner entry -- but a different detail under the
    same capability gets its own separate pending entry, since it's a
    different call the human hasn't seen yet.
    """
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": []})
    if capability in session["approved"]:
        return ""
    for p in session["pending"]:
        if p["capability"] == capability and p["detail"] == detail:
            return p["id"]
    req_id = uuid.uuid4().hex[:12]
    session["pending"].append({
        "id": req_id,
        "capability": capability,
        "detail": detail,
        "note": note,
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


def approve_once(session_id: str, req_id: str) -> None:
    """Grant single-use approval for exactly the pending request `req_id`.

    Looks up that request's (capability, detail) and queues a grant bound
    to that exact pair -- consume_once() only matches this specific call,
    not any other call under the same capability. No-op if req_id isn't
    found (already resolved or expired).
    """
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": [], "once": []})
    match = next((p for p in session["pending"] if p["id"] == req_id), None)
    if match is None:
        return
    once = session.setdefault("once", [])
    once.append({"capability": match["capability"], "detail": match["detail"], "granted_at": time.time()})
    session["pending"] = [p for p in session["pending"] if p["id"] != req_id]
    _save(data)


def deny(session_id: str, req_id: str) -> None:
    """Deny exactly the pending request `req_id`, leaving any other pending
    calls (even under the same capability) untouched."""
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": []})
    session["pending"] = [p for p in session["pending"] if p["id"] != req_id]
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
