"""Generalized per-item approval for unsafe (safe=False) tools in ask mode.

The domain-approval flow (kernel's /pending, /approve-domain, /deny-domain)
and the vault-request flow (cortex.vault.requests) each solved this for one
specific capability. This module generalizes the same shape -- request,
show a banner, human approves/denies -- for any other unsafe tool.

Approval is per (session, capability) and only meaningful in "ask" mode:
basic mode can't reach unsafe tools at all, and dangerous mode is already
full trust with no per-call friction (see mode.py's tier vocabulary).

Execution authority for a pending call now lives in LangGraph's own
interrupt()/Command(resume=) mechanism (see cortex.tools.spec's _build_tool
and cortex.agent.loop's "blocked" handling) -- the graph genuinely pauses
mid-tool-call rather than a tool returning a "please wait" string for the
model to narrate. This module is the *display* side only: `request()` is
called once the interrupt's real id is known (after the pause is observed),
so `pending` here always mirrors real paused graph state, never drives a
resume decision itself. The once-only "approve just this call" grant that
used to be a separate store (consume_once/approve_once/"once") is gone --
resuming a specific interrupt id *is* the once-grant now, scoped by
construction to the exact paused call, with no separate bookkeeping needed.

One grant shape stays a standing store: `approve` (session) covers every
*future* call to that capability for the rest of the session -- "ask once",
not "ask every call". revoke() undoes this mid-session without needing a
new session.

One turn can pause on several interrupts at once (independent gated calls
in one parallel tool step -- see cortex.tools.spec._build_tool). LangGraph
resolves that whole step as a unit: Command(resume={one_id: ...}) while a
sibling id is still undecided replays every task in the step (confirmed
live -- it produced a stale, re-added pending entry and, worse, is a real
concurrency hazard if two approve/deny clicks land close together and both
fire their own resume against the same thread). So a decision from
set_decision() never resumes by itself -- see pop_decided() and
cortex.web.routes.chat.approvals' _decide_and_maybe_resume for the
decide-all-then-resume-once flow this drives.
"""

from __future__ import annotations

import json
import os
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


def request(session_id: str, req_id: str, capability: str, detail: str = "", note: str = "") -> None:
    """Record a pending approval request for display, keyed by the graph's
    own interrupt id.

    Unlike the old uuid-generated id, `req_id` is handed in by the caller
    (cortex.agent.loop, right after observing the paused interrupt) --
    it must be the exact langgraph Interrupt.id so the approve/deny routes
    can build Command(resume={req_id: decision}) directly from what the
    banner shows, with no separate id-mapping layer. `detail` is the exact
    call (see cortex.tools.spec.format_call), shown in the banner so the
    user can see what they're approving. `note` is purely for display
    (e.g. the risk classifier's reason).
    """
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": []})
    if any(p["id"] == req_id for p in session["pending"]):
        return
    session["pending"].append({
        "id": req_id,
        "capability": capability,
        "detail": detail,
        "note": note,
    })
    _save(data)


def list_pending(session_id: str) -> list[dict]:
    """Return this session's pending approval requests."""
    data = _load()
    return list(data.get(session_id, {}).get("pending", []))


def approve(session_id: str, capability: str) -> None:
    """Approve a capability for the rest of this session -- future calls to
    it skip the gate entirely (see cortex.tools.spec._needs_capability_check).

    Deliberately does NOT touch `pending`: the currently-pending call under
    this capability still needs its own decision recorded via
    set_decision() before it can resume (see pop_decided()) -- approving the
    capability going forward and deciding the one call already paused on it
    are separate facts now, unlike the old design where they collapsed into
    one action."""
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": []})
    if capability not in session["approved"]:
        session["approved"].append(capability)
    _save(data)


def set_decision(session_id: str, req_id: str, decision: str) -> None:
    """Record approved/denied on the pending entry `req_id`, without
    resuming anything yet -- see pop_decided() for when a resume actually
    fires."""
    data = _load()
    session = data.setdefault(session_id, {"approved": [], "pending": []})
    for p in session["pending"]:
        if p["id"] == req_id:
            p["decision"] = decision
            break
    _save(data)


def pop_decided(session_id: str) -> dict[str, str]:
    """If every pending entry for this session has a decision, clear them
    all and return {req_id: decision} to resume with in one
    Command(resume=...) call. Returns {} (and leaves state untouched)
    if `pending` is empty or anything is still undecided.

    No `await` happens between the check and the clear, so two callers
    racing this in the same asyncio event loop can't both see "all decided"
    -- whichever runs first empties `pending`, so the second always finds
    nothing left to pop. This is what makes decide-all-then-resume-once
    safe to call from every approve/deny route without a separate lock;
    see the module docstring for why a resume can't fire per-click instead.
    """
    data = _load()
    session = data.get(session_id, {})
    pending = session.get("pending", [])
    if not pending or any("decision" not in p for p in pending):
        return {}
    result = {p["id"]: p["decision"] for p in pending}
    session["pending"] = []
    _save(data)
    return result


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
