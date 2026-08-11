"""Chat capability/domain approval-banner action routes.

Split out of the old flat chat.py (Phase 2, see
claude-plans/vectorized-purring-turtle.md).
"""

import httpx
from fastapi import APIRouter, Request, Depends
from fastapi.responses import HTMLResponse

from cortex.web.routes.deps import require_user
from cortex import kernel_client

from .partials import _resume_if_blocked_html, _resume_domain_approved_html


def make_router():
    r = APIRouter()

    @r.post("/chat/approve-capability")
    async def chat_approve_capability(request: Request, user: str = Depends(require_user)):
        from cortex import approvals
        form = await request.form()
        capability = form.get("capability", "")
        session_id = request.cookies.get("session_id", "default")
        if capability:
            approvals.approve(session_id, capability)
        return HTMLResponse(_resume_if_blocked_html(session_id, capability))

    @r.post("/chat/approve-once-capability")
    async def chat_approve_once_capability(request: Request, user: str = Depends(require_user)):
        from cortex import approvals
        form = await request.form()
        req_id = form.get("id", "")
        capability = form.get("capability", "")
        session_id = request.cookies.get("session_id", "default")
        if req_id:
            approvals.approve_once(session_id, req_id)
        return HTMLResponse(_resume_if_blocked_html(session_id, capability))

    @r.post("/chat/deny-capability")
    async def chat_deny_capability(request: Request, user: str = Depends(require_user)):
        from cortex import approvals
        form = await request.form()
        req_id = form.get("id", "")
        capability = form.get("capability", "")
        session_id = request.cookies.get("session_id", "default")
        if req_id:
            approvals.deny(session_id, req_id)
        # A denial still resolves the turn's block same as an approval would
        # -- if it was the last pending item, the agent needs the nudge to
        # see the denial and move on, not sit stalled until the user types
        # something new. See _has_pending_approvals for the same-turn gate.
        return HTMLResponse(_resume_if_blocked_html(session_id, capability))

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
        # Capability approval auto-resumes a blocked agent (see
        # _resume_if_blocked_html); domain approval used to just clear the
        # banner and silently leave the agent stalled -- same-looking
        # banner, inconsistent behavior. Domain blocks don't share
        # gate_check's sentinel (see _resume_domain_approved_html's
        # docstring), so this resumes unconditionally instead of detecting.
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
