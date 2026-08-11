"""Chat capability/domain approval-banner action routes.

Split out of the old flat chat.py (Phase 2, see
claude-plans/vectorized-purring-turtle.md).
"""

import asyncio
import uuid

import httpx
from fastapi import APIRouter, Request, Depends
from fastapi.responses import HTMLResponse

from cortex.web.routes.deps import require_user
from cortex import kernel_client

from .partials import _resume_domain_approved_html, _stream_div_html


def _decide_and_maybe_resume(session_id: str, user: str, req_id: str, decision: str) -> str:
    """Record `decision` on the pending entry `req_id`; if that was the last
    undecided entry for this session, fire ONE background turn resuming
    every decided interrupt at once and return the same SSE-connect
    fragment chat_send returns for a brand-new turn. Otherwise just
    re-render the banner showing this card as decided-but-waiting.

    One agent turn can pause on several interrupts at once (independent
    gated calls in a parallel tool step). LangGraph resolves that step as
    one unit -- Command(resume=...) for only some of them replays every
    task in the step and leaves it half-open, which live-tested as a stale
    re-added pending entry and, worse, is a real concurrency hazard if two
    approve/deny clicks fire their own resume against the same thread
    close together (langgraph doesn't support concurrent invocation of one
    thread). Deciding every pending card before resuming, once, avoids
    both -- see cortex.approvals.pop_decided's docstring for why this is
    also race-safe against two near-simultaneous clicks.
    """
    from cortex import approvals
    from cortex.web.routes.deps import get_agent
    from cortex.mode import get_mode
    from .partials import _approval_banner_html

    approvals.set_decision(session_id, req_id, decision)
    resume_map = approvals.pop_decided(session_id)
    if not resume_map:
        return _approval_banner_html(session_id)

    stream_id = uuid.uuid4().hex[:12]
    mode = get_mode(session_id)
    asyncio.create_task(get_agent()._process_message({
        "user": user, "session_id": session_id, "stream_id": stream_id,
        "mode": mode, "resume": resume_map,
    }))
    # Main response (_stream_div_html) targets .messages-list, same as a
    # brand-new turn from chat_send -- the resumed tool calls and whatever
    # follows them belong in the transcript, not inside the banner. The
    # banner itself updates via this OOB swap (it already emits its own
    # hx-swap-oob="outerHTML" wrapper) so the just-resolved cards disappear
    # immediately rather than waiting on the next poll.
    return _stream_div_html(stream_id) + _approval_banner_html(session_id)


def make_router():
    r = APIRouter()

    @r.post("/chat/approve-capability")
    async def chat_approve_capability(request: Request, user: str = Depends(require_user)):
        from cortex import approvals
        form = await request.form()
        req_id = form.get("id", "")
        capability = form.get("capability", "")
        session_id = request.cookies.get("session_id", "default")
        if capability:
            approvals.approve(session_id, capability)
        if not req_id:
            return HTMLResponse("")
        return HTMLResponse(_decide_and_maybe_resume(session_id, user, req_id, "approved"))

    @r.post("/chat/approve-once-capability")
    async def chat_approve_once_capability(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        req_id = form.get("id", "")
        session_id = request.cookies.get("session_id", "default")
        if not req_id:
            return HTMLResponse("")
        return HTMLResponse(_decide_and_maybe_resume(session_id, user, req_id, "approved"))

    @r.post("/chat/deny-capability")
    async def chat_deny_capability(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        req_id = form.get("id", "")
        session_id = request.cookies.get("session_id", "default")
        if not req_id:
            return HTMLResponse("")
        return HTMLResponse(_decide_and_maybe_resume(session_id, user, req_id, "denied"))

    @r.post("/chat/revoke-capability")
    async def chat_revoke_capability(request: Request, user: str = Depends(require_user)):
        """Revoke an already-approved capability mid-session — the next call to it
        re-prompts, same as if it had never been approved."""
        from cortex import approvals
        form = await request.form()
        capability = form.get("capability", "")
        session_id = request.cookies.get("session_id", "default")
        if capability:
            approvals.revoke(session_id, capability)
        return HTMLResponse("")

    @r.post("/chat/approve-domain")
    async def chat_approve_domain(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        domain = form.get("domain", "")
        session_id = request.cookies.get("session_id", "default")
        if not domain:
            return HTMLResponse("")
        try:
            httpx.post("http://kernel:8103/approve-domain",
                       json={"sessionId": session_id, "domain": domain},
                       headers=kernel_client.admin_headers(), timeout=3.0)
        except Exception:
            pass
        # Capability approval auto-resumes a blocked agent directly (see
        # _decide_and_maybe_resume); domain approval can't hook into
        # interrupt() the same way (see _resume_domain_approved_html's
        # docstring), so this still resumes unconditionally via the
        # synthetic-nudge path instead.
        return HTMLResponse(_resume_domain_approved_html(session_id))

    @r.post("/chat/deny-domain")
    async def chat_deny_domain(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        domain = form.get("domain", "")
        session_id = request.cookies.get("session_id", "default")
        if not domain:
            return HTMLResponse("")
        try:
            httpx.post("http://kernel:8103/deny-domain",
                       json={"sessionId": session_id, "domain": domain},
                       headers=kernel_client.admin_headers(), timeout=3.0)
        except Exception:
            pass
        return HTMLResponse(_resume_domain_approved_html(session_id))

    @r.post("/chat/revoke-domain")
    async def chat_revoke_domain(request: Request, user: str = Depends(require_user)):
        """Revoke an already-approved domain mid-session -- the next request
        to it re-prompts, same as if it had never been approved."""
        form = await request.form()
        domain = form.get("domain", "")
        session_id = request.cookies.get("session_id", "default")
        if not domain:
            return HTMLResponse("")
        try:
            httpx.post("http://kernel:8103/remove-domain",
                       json={"sessionId": session_id, "domain": domain},
                       headers=kernel_client.admin_headers(), timeout=3.0)
        except Exception:
            pass
        return HTMLResponse("")

    return r


router = make_router()
