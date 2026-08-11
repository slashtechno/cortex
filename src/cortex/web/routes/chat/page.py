"""Chat page/session-lifecycle routes: full page load, new/rename/delete,
mode/thinking/real-browser toggles, and the /chat/status poll + reconnect.

Split out of the old flat chat.py (Phase 2, see
claude-plans/vectorized-purring-turtle.md).
"""

import httpx
from fastapi import APIRouter, Request, Depends
from fastapi.responses import HTMLResponse

from cortex.agent.models import list_ollama_models, get_model_capabilities
from cortex.agent.messages import load_thread_messages
from cortex.memory import (list_sessions, rename_session, delete_session,
                           get_session, set_session_model, get_session_model,
                           set_session_thinking, get_session_thinking)
from cortex.mode import get_mode, set_mode
from cortex import runstate
from cortex.config import load as load_config
from cortex.web.templates import layout, h
from cortex.web.components import message, empty, tool_call, relative_time, icon, model_option
from cortex.web.routes.deps import require_user
from cortex import kernel_client

from .partials import (_session_item_html, _mode_pill_html, _real_browser_toggle_html,
                       _thinking_picker_html, _sidebar_bits, _rail_sessions_html,
                       _stream_div_html, _chat_shell_html, _domain_banner_html,
                       _vault_banner_html, _approval_banner_html, _sidebar_oob)


def make_router():
    r = APIRouter()

    @r.get("/chat")
    async def chat_page(request: Request, user: str = Depends(require_user)):
        session_id = request.query_params.get("session",
                                              request.cookies.get("session_id", ""))
        current_mode = get_mode(session_id or "default")

        # Sync mode to kernel on page load (handles kernel restart losing egress state)
        if session_id:
            try:
                async with httpx.AsyncClient(timeout=3.0) as client:
                    await client.post("http://kernel:8103/set-mode",
                                      json={"sessionId": session_id, "mode": current_mode},
                                      headers=kernel_client.admin_headers())
            except Exception:
                pass
        config = load_config()
        default_model = config.get("model", {}).get("name", "deepseek-v4-flash")
        thinking = (config.get("model", {}).get("thinking", "high") or "high").lower()

        # Per-session model and thinking (set by the chat picker, never global)
        model_name = (session_id and get_session(user, session_id) and
                      get_session_model(user, session_id)) or default_model
        current_thinking = (
            session_id and get_session_thinking(user, session_id)
        ) or thinking

        # Model picker with capability badges
        available = list_ollama_models(config.get("model", {}).get("base_url") or "https://ollama.com/v1")
        if model_name not in available:
            available = sorted(set([model_name, *available]))
        model_opts = "".join(
            model_option(m, m == model_name)
            for m in available
        )

        # Sessions sidebar
        sessions = list_sessions(user)
        current_title = next(
            (s.get("title", "New Chat") for s in sessions if s["id"] == session_id),
            "New Chat"
        )

        # Messages
        messages_html = ""
        if session_id:
            for m in load_thread_messages(session_id):
                role = m.get("role", "user")
                if role == "user":
                    attach_html = "".join(f'<div class="msg-attach-name">{h(fn)}</div>'
                                          for fn in m.get("attachments") or [])
                    messages_html += message(h(m.get("content", "")) + attach_html, role="user", ts=m.get("ts"))
                elif role == "assistant":
                    messages_html += message(m.get("content", ""), role="assistant", ts=m.get("ts"))
                elif role == "tool":
                    result = m.get("result", "")
                    if isinstance(result, str) and result.startswith("ARTIFACT:"):
                        from cortex.agent.artifacts import get as _get_artifact
                        from cortex.web.components import artifact_card
                        aid = result.split(":", 1)[1].split(" ", 1)[0]
                        art = _get_artifact(aid)
                        if art:
                            # No uid here -- uid triggers hx-swap-oob="outerHTML"
                            # in artifact_card(), which is only correct when
                            # replacing an existing live "loading" card during
                            # an SSE run. On a plain page load there's nothing
                            # to swap into, so htmx would silently discard the
                            # element entirely -- the artifact would never
                            # render at all on reload.
                            messages_html += artifact_card(art["kind"], art["content"],
                                                           title=art.get("title", ""))
                        else:
                            messages_html += tool_call(m.get("tool_name", "tool"), status="done",
                                                       args=m.get("args", {}), result=result,
                                                       duration=m.get("duration"))
                    else:
                        messages_html += tool_call(m.get("tool_name", "tool"), status="done",
                                                   args=m.get("args", {}), result=result,
                                                   duration=m.get("duration"))
            # Errors (including "Agent run interrupted -- server restarted"
            # from runstate.reconcile_orphaned_runs) live in the ephemeral
            # per-turn event log, not the LangGraph checkpoint that
            # load_thread_messages reads -- load_thread_messages has no
            # concept of an error role at all, so this is the only place
            # they're rendered on reload.
            from cortex.memory import get_session_events
            for ev in get_session_events(user, session_id):
                if ev.get("role") == "error":
                    messages_html += message(ev.get("content", ""), role="error",
                                             resumable=ev.get("resumable", False))
        if not messages_html:
            messages_html = empty("Send a message to start", "chat-dots")

        brand_line = f'{h(model_name)} <span class="think-badge">{icon("brain")} {h(thinking)}</span>'
        body = _chat_shell_html(user, session_id, current_title, brand_line,
                                current_mode, current_thinking, model_opts, messages_html)
        sidebar_extra = _rail_sessions_html(user, session_id)
        resp = HTMLResponse(layout("Chat", body, user=user, sidebar_extra=sidebar_extra))
        if session_id:
            resp.set_cookie(key="session_id", value=session_id)
        return resp

    @r.post("/chat/new")
    async def chat_new(request: Request, user: str = Depends(require_user)):
        # Don't create a session yet — just show a blank chat. The session
        # is created on first message (chat_send handles that). This avoids
        # cluttering the sidebar with empty sessions the user never typed in.
        #
        # We render the page directly (not a redirect) because htmx's
        # handling of Set-Cookie during redirects is unreliable — the cookie
        # deletion can be lost, causing the old session_id to persist and
        # the blank chat to appear as a saved entry in the sidebar.
        current_mode = get_mode("default")
        config = load_config()
        default_model = config.get("model", {}).get("name", "deepseek-v4-flash")
        thinking = (config.get("model", {}).get("thinking", "high") or "high").lower()
        available = list_ollama_models(config.get("model", {}).get("base_url") or "https://ollama.com/v1")
        if default_model not in available:
            available = sorted(set([default_model, *available]))
        model_opts = "".join(model_option(m, m == default_model) for m in available)

        # Returns just the <main> inner fragment (targeted by the New-session
        # button's hx-target="main" hx-swap="innerHTML"), NOT a full layout()
        # document. Swapping a whole <!doctype> document into <body> only
        # worked via browser error-recovery; a fragment is what htmx expects.
        body = _chat_shell_html(user, "", "New Chat", "New Chat", current_mode, thinking,
                                model_opts, empty("Send a message to start", "chat-dots"))
        # Sidebar OOB refresh with session_id="" so no row is left showing
        # "active" -- without this the previously-open session's row keeps
        # its .active class since this response only swaps <main>.
        resp = HTMLResponse(body + _sidebar_oob(user, ""))
        resp.delete_cookie("session_id")
        return resp

    @r.post("/chat/rename")
    async def chat_rename(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        session_id = form.get("session_id", "")
        new_title = form.get("title", "").strip()
        current_session = request.cookies.get("session_id", "")
        if session_id and new_title:
            rename_session(user, session_id, new_title)
        for s in list_sessions(user):
            if s["id"] == session_id:
                return HTMLResponse(_session_item_html(
                    s["id"], new_title, relative_time(s.get("updated")),
                    session_id == current_session))
        return HTMLResponse("")

    @r.post("/chat/delete-session")
    async def chat_delete(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        session_id = form.get("session_id")
        if not session_id:
            return HTMLResponse("")
        delete_session(user, session_id)
        # The delete button's own hx-swap only removes this row from the
        # sidebar list -- if the deleted session was the one currently open,
        # the message pane and header are a separate DOM region that swap
        # never touches, so they'd keep showing the now-deleted session's
        # stale content. Force a full navigation back to /chat in that case
        # (and drop the cookie so it doesn't keep pointing at a dead
        # session_id) -- htmx honors HX-Redirect over the form's own swap.
        current_session = request.cookies.get("session_id", "")
        if session_id == current_session:
            resp = HTMLResponse("", headers={"HX-Redirect": "/chat"})
            resp.delete_cookie("session_id")
            return resp
        return HTMLResponse("")

    @r.post("/chat/mode")
    async def chat_mode(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        raw = form.get("mode", "basic")
        tier = raw if raw in ("basic", "ask", "dangerous") else "basic"
        session_id = request.cookies.get("session_id", "default")
        set_mode(session_id, tier)

        # Notify kernel of the mode change (async, non-blocking). cortex and
        # kernel share one tier vocabulary now, so this is a direct pass-through
        # -- no more translating between cortex's mode and kernel's mode.
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                await client.post("http://kernel:8103/set-mode",
                                  json={"sessionId": session_id, "mode": tier},
                                  headers=kernel_client.admin_headers())
        except Exception:
            pass

        return HTMLResponse(_mode_pill_html(tier))

    @r.post("/chat/real-browser")
    async def chat_real_browser(request: Request, user: str = Depends(require_user)):
        """Toggle real-browser mode for this session (see cortex.real_browser)."""
        from cortex import real_browser
        form = await request.form()
        want_on = form.get("real", "0") == "1"
        session_id = request.cookies.get("session_id", "default")
        real_browser.set_real(session_id, want_on)
        return HTMLResponse(_real_browser_toggle_html(session_id))

    @r.post("/chat/thinking")
    async def chat_thinking(request: Request, user: str = Depends(require_user)):
        """Set the thinking effort for this session (per-session, not global)."""
        form = await request.form()
        raw = form.get("thinking", "high")
        tier = raw if raw in ("off", "low", "medium", "high", "max") else "high"
        session_id = request.cookies.get("session_id", "")
        if session_id:
            set_session_thinking(user, session_id, tier)
        return HTMLResponse(_thinking_picker_html(tier))

    @r.get("/chat/status")
    async def chat_status(request: Request, user: str = Depends(require_user)):
        """Single poll endpoint driving all live chat reactivity.

        Replaces three separate 3s polls (domain/vault/approval banners) and
        the SSE-open/close-driven stop button. Returns OOB-swap divs only
        (hx-swap="none" on the trigger div) -- this is the one place both
        chat_page and the chat_new fragment converge on for "what's
        happening right now", so reload and hx-boost navigation can no
        longer disagree about it.
        """
        session_id = request.cookies.get("session_id", "default")
        run_session_id = request.cookies.get("session_id", "")
        stream_id = runstate.get_running_stream(user, run_session_id) if run_session_id else None
        running = "true" if stream_id else "false"

        html = (
            _domain_banner_html(session_id) +
            await _vault_banner_html() +
            _approval_banner_html(session_id) +
            f'<div id="run-state" hx-swap-oob="outerHTML" '
            f'data-running="{running}" data-stream-id="{h(stream_id or "")}"></div>'
        )
        return HTMLResponse(html)

    @r.get("/chat/reconnect")
    async def chat_reconnect(stream_id: str, user: str = Depends(require_user)):
        """Return the SSE-connect fragment for an already-running stream.

        Called by app.js when /chat/status reports a run in progress that
        this tab hasn't connected to yet (e.g. after a reload, or after
        hx-boost navigating back into a session with a run still going).
        """
        return HTMLResponse(_stream_div_html(stream_id))

    @r.post("/chat/dismiss-vault-request")
    async def chat_dismiss_vault(request: Request, user: str = Depends(require_user)):
        from cortex.vault.requests import dismiss
        form = await request.form()
        if form.get("id"):
            dismiss(form.get("id"))
        return HTMLResponse("")

    return r


router = make_router()
