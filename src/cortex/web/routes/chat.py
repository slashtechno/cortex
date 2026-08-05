"""Chat routes — main conversation page, send, SSE stream, mode toggle."""

import asyncio
import uuid
from datetime import datetime, timezone

import httpx
from fastapi import Request, Depends
from fastapi.responses import HTMLResponse, StreamingResponse

from cortex.agent import (get_event_queue, has_event_queue, has_running_agent,
                          list_ollama_models, get_model_context_length,
                          get_model_capabilities)
from cortex.agent.messages import load_thread_messages
from cortex.memory import (list_sessions, create_session, rename_session,
                           delete_session, get_session, get_session_events,
                           clear_session_events, touch_session,
                           set_session_model, get_session_model,
                           set_session_thinking, get_session_thinking,
                           set_session_stream_id, get_session_stream_id)
from cortex.mode import get_mode, set_mode
from cortex.config import load as load_config
from cortex.vault.requests import list_pending as list_vault_pending
from cortex.skills.registry import list_active as list_active_skills
from cortex.memory import get_facts
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.components import message, empty, tool_call, relative_time, icon
from cortex.web.routes.deps import require_user, get_agent
from cortex import kernel_client


def make_router():
    r = __import__('fastapi').APIRouter()

    # ── Helpers ──────────────────────────────────────────────────────────────

    def _model_option_html(model_id: str, selected: bool) -> str:
        """Model <option> with capability badges (vision, context length)."""
        caps = get_model_capabilities(model_id)
        label = h(model_id)
        badges = []
        if caps.get("vision"):
            badges.append("📷")
        ctx = caps.get("context_length")
        if ctx:
            if ctx >= 1_000_000:
                badges.append("1M")
            elif ctx >= 128_000:
                badges.append(f"{ctx // 1000}K")
            else:
                badges.append(f"{ctx // 1000}K")
        badge_str = f" {' '.join(badges)}" if badges else ""
        title = f"Vision: {caps.get('vision', False)} | Context: {ctx or '?'} | Thinking: {caps.get('supports_thinking', False)}"
        return f'<option value="{h(model_id)}"{" selected" if selected else ""} title="{h(title)}">{label}{badge_str}</option>'

    def _session_item_html(sid: str, title: str, rel: str, active: bool) -> str:
        """Sidebar session row. Extracted so chat_page and chat_rename can't drift."""
        sid, title = h(sid), h(title)
        active_cls = "active" if active else ""
        # The whole item is an <a> — hx-boost="true" on <body> intercepts link
        # clicks and does AJAX navigation automatically, no JS needed. The
        # title/meta/actions are all inside the anchor, so the entire card is
        # clickable. hx-boost preserves the swap strategy from the global
        # setting, targeting <main>.
        return f"""<a class="session-item {active_cls}" href="/chat?session={sid}" id="session-{sid}">
            <div class="session-title-edit" id="title-{sid}">
                <div class="title">{title}</div>
            </div>
            <div class="session-item-actions">
                <span class="meta">{rel}</span>
                <button type="button" class="btn-icon-session" title="Rename"
                        onclick="event.preventDefault(); showRenameForm('{sid}')">{icon('pencil')}</button>
                <form hx-post="/chat/delete-session" hx-target="#session-{sid}" hx-swap="delete"
                      hx-confirm="Delete this session?" style="display:inline">
                    <input type="hidden" name="session_id" value="{sid}">
                    <button type="submit" class="btn-icon-session" title="Delete session"
                            onclick="event.stopPropagation()">{icon('x')}</button>
                </form>
            </div>
            <form id="rename-form-{sid}" class="d-none" hx-post="/chat/rename"
                  hx-target="#session-{sid}" hx-swap="outerHTML">
                <input type="hidden" name="session_id" value="{sid}">
                <input type="text" name="title" value="{title}" autofocus
                    style="width:100%;padding:2px 4px;font-size:13px;background:var(--bg-primary);
                           color:var(--text-primary);border:1px solid var(--border);border-radius:4px"
                    onkeydown="if(event.key==='Enter'){{this.form.requestSubmit();}}
                               if(event.key==='Escape'){{hideRenameForm('{sid}');}}">
            </form>
        </a>"""

    def _mode_pill_html(current_mode: str) -> str:
        """Mode toggle pill — used by both chat_page and chat_mode."""
        basic_on = "active" if current_mode == "basic" else ""
        ask_on = "active" if current_mode == "ask" else ""
        dangerous_on = "active" if current_mode == "dangerous" else ""
        hint = {
            "basic": "Basic — web search, fetch, calculator only",
            "ask": "Ask — workspace + browser, proxy enforced, approval required",
            "dangerous": "Dangerous — direct internet, unrestricted tools",
        }.get(current_mode, "")
        return f"""<div id="mode-pill" class="mode-pill">
            <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
                <input type="hidden" name="mode" value="basic">
                <button type="button" class="{basic_on}" onclick="this.closest('form').requestSubmit()">
                    {icon('lock')}<span class="lbl"> Basic</span>
                </button>
            </form>
            <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
                <input type="hidden" name="mode" value="ask">
                <button type="button" class="{ask_on}" onclick="this.closest('form').requestSubmit()">
                    {icon('globe')}<span class="lbl"> Ask</span>
                </button>
            </form>
            <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
                <input type="hidden" name="mode" value="dangerous">
                <button type="button" class="{dangerous_on}" onclick="this.closest('form').requestSubmit()">
                    {icon('robot')}<span class="lbl"> Dangerous</span>
                </button>
            </form>
        </div>
        <div class="mode-hint">{hint}</div>"""

    def _thinking_picker_html(current_thinking: str) -> str:
        """Thinking effort picker pill — per-session, mirrors the mode pill pattern."""
        opts = [
            ("off", "Off"),
            ("low", "Low"),
            ("medium", "Med"),
            ("high", "High"),
            ("max", "Max"),
        ]
        buttons = "".join(
            f"""<form hx-post="/chat/thinking" hx-target="#thinking-pill" hx-swap="outerHTML" style="display:contents">
                <input type="hidden" name="thinking" value="{v}">
                <button type="button" class="{"active" if current_thinking == v else ""}"
                        onclick="this.closest('form').requestSubmit()">{l}</button>
            </form>"""
            for v, l in opts
        )
        return f'<div id="thinking-pill" class="mode-pill">{buttons}</div>'

    # ── Routes ────────────────────────────────────────────────────────────────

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
        available = list_ollama_models()
        if model_name not in available:
            available = sorted(set([model_name, *available]))
        model_opts = "".join(
            _model_option_html(m, m == model_name)
            for m in available
        )

        # Sessions sidebar
        sessions = list_sessions(user)
        current_title = next(
            (s.get("title", "New Chat") for s in sessions if s["id"] == session_id),
            "New Chat"
        )
        sidebar_items = "".join(
            _session_item_html(s["id"], s["title"], relative_time(s.get("updated")),
                               s["id"] == session_id)
            for s in sessions
        ) or '<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:13px">No sessions yet</div>'

        skills = list_active_skills()
        facts = get_facts(user)
        ctx_html = (
            f'<div class="ctx-link" onclick="window.location=\'/memory\'"><span>Memory</span></div>'
            f'<div class="ctx-link" onclick="window.location=\'/skills\'"><span>Skills</span>'
            f'<span class="count">{len(skills)}</span></div>'
            f'<div class="ctx-link" onclick="window.location=\'/memory\'"><span>Facts</span>'
            f'<span class="count">{len(facts)}</span></div>'
        )
        sidebar_foot = (
            f'<div class="sidebar-foot">'
            f'<div class="ctx-link" onclick="window.location=\'/settings\'">'
            f'<span>{icon("gear")} Settings</span>{icon("chevron-right")}</div></div>'
        )

        # Messages
        messages_html = ""
        if session_id:
            for m in load_thread_messages(session_id):
                role = m.get("role", "user")
                if role == "user":
                    messages_html += message(h(m.get("content", "")), role="user", ts=m.get("ts"))
                elif role == "assistant":
                    messages_html += message(m.get("content", ""), role="assistant", ts=m.get("ts"))
                elif role == "error":
                    messages_html += message(m.get("content", ""), role="error")
                elif role == "tool":
                    result = m.get("result", "")
                    if isinstance(result, str) and result.startswith("ARTIFACT:"):
                        from cortex.agent.artifacts import get as _get_artifact
                        from cortex.web.components import artifact_card
                        aid = result.split(":", 1)[1].split(" ", 1)[0]
                        art = _get_artifact(aid)
                        if art:
                            messages_html += artifact_card(art["kind"], art["content"],
                                                           title=art.get("title", ""),
                                                           uid=m.get("tool_name"))
                        else:
                            messages_html += tool_call(m.get("tool_name", "tool"), status="done",
                                                       args=m.get("args", {}), result=result,
                                                       duration=m.get("duration"))
                    else:
                        messages_html += tool_call(m.get("tool_name", "tool"), status="done",
                                                   args=m.get("args", {}), result=result,
                                                   duration=m.get("duration"))
        if not messages_html:
            messages_html = empty("Send a message to start", "chat-dots")

        # Reconnect to an in-progress SSE stream on page reload
        resume_stream = ""
        if session_id:
            sid = get_session_stream_id(user, session_id)
            if sid and has_event_queue(sid):
                resume_stream = f"""<div hx-ext="sse"
                    sse-connect="/chat/stream?stream_id={sid}"
                    sse-swap="done" hx-swap="outerHTML">
                    <div sse-swap="tool_start" hx-swap="beforeend"></div>
                    <div sse-swap="tool_end" hx-swap="beforeend"></div>
                    <div class="thinking-indicator">{icon('arrow-repeat')} Cortex is working…</div>
                    <div id="response-stream" sse-swap="response_chunk" hx-swap="beforeend"></div>
                </div>"""

        resp = HTMLResponse(layout("Chat", f"""
        <div class="chat-layout">
            <div class="drawer-backdrop" onclick="toggleSidebar()"></div>
            <aside class="sidebar">
                <div class="sidebar-brand">
                    <div class="app-name">{icon('cpu-fill')} Cortex</div>
                    <div class="model-name">{h(model_name)} <span class="think-badge">{icon('brain')} {h(thinking)}</span></div>
                </div>
                <div class="sidebar-section-label">Sessions
                    <button class="btn-icon" title="New session" hx-post="/chat/new"
                            hx-target="main" hx-swap="innerHTML">{icon('plus-lg')}</button>
                </div>
                <div class="sidebar-body">{sidebar_items}</div>
                <div class="sidebar-section-label">Context</div>
                <div class="sidebar-body" style="padding-top:0">{ctx_html}</div>
                {sidebar_foot}
            </aside>
            <div class="chat-main">
                <div class="chat-header">
                    <button class="drawer-toggle" onclick="toggleSidebar()" aria-label="Sessions">{icon('list')}</button>
                    <div class="sess-head">
                        <div class="sess-name">{h(current_title)}</div>
                        <div class="sess-status"><span class="status-dot"></span><span class="status-label">Active</span></div>
                    </div>
                    <div class="mode-wrap">{_mode_pill_html(current_mode)}{_thinking_picker_html(current_thinking)}</div>
                    <button class="btn-icon btn-stop-header" id="header-stop-btn" style="display:none"
                            onclick="stopAgent()" title="Stop agent" aria-label="Stop agent">
                        {icon('stop-fill')}
                    </button>
                    <button class="btn-icon" onclick="toggleBrowserPanel()" title="Browser">{icon('window')}</button>
                </div>
                <div id="messages" class="chat-messages">
                    <div class="messages-list">{messages_html}</div>
                    {resume_stream}
                </div>
                <div id="browser-panel" class="browser-panel d-none">
                    <div class="browser-panel-head">
                        {icon('window')} <span>Browser</span>
                        <span id="browser-conn-status" style="color:var(--text-muted)">connecting…</span>
                        <span class="spacer"></span>
                        <span id="browser-control-badge"><span class="badge badge-success">Agent has control</span></span>
                        <button class="btn-sm" onclick="browserTakeControl()">Take control</button>
                        <button class="btn-sm" onclick="browserReturnControl()">Return control</button>
                        <button class="btn-icon" onclick="toggleBrowserPanel()" title="Close">{icon('x')}</button>
                    </div>
                    <img id="browser-frame" alt="Live browser view">
                </div>
                <div id="domain-banner" hx-get="/chat/pending" hx-trigger="load, every 3s"
                     hx-swap="innerHTML"></div>
                <div id="vault-banner" hx-get="/chat/vault-pending" hx-trigger="load, every 3s"
                     hx-swap="innerHTML"></div>
                <div id="approval-banner" hx-get="/chat/approval-pending" hx-trigger="load, every 3s"
                     hx-swap="innerHTML"></div>
                <div class="chat-input">
                    <div id="agent-status-bar" class="status-bar" style="display:none">
                        <span class="status-steering-hint">Queued input waiting — agent finishing current task</span>
                        <button type="button" class="btn btn-stop" onclick="stopAgent()"
                                title="Stop the running agent">Stop</button>
                    </div>
                    <form class="input-row" hx-post="/chat/send" hx-target=".messages-list"
                          hx-swap="beforeend" hx-on::after-request="this.elements['text'].value=''">
                        <select name="model" class="model-select" title="Model for this message">
                            {model_opts}
                        </select>
                        <input type="text" name="text" placeholder="Message Cortex…" autofocus>
                        <button type="submit" class="btn-send">{icon('send')} <span class="lbl">Send</span></button>
                    </form>
                </div>
            </div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))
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
        sessions = list_sessions(user)
        sidebar_items = "".join(
            _session_item_html(s["id"], s["title"], relative_time(s.get("updated")), False)
            for s in sessions
        ) or '<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:13px">No sessions yet</div>'
        skills = list_active_skills()
        facts = get_facts(user)
        ctx_html = (
            f'<div class="ctx-link" onclick="window.location=\'/memory\'"><span>Memory</span></div>'
            f'<div class="ctx-link" onclick="window.location=\'/skills\'"><span>Skills</span>'
            f'<span class="count">{len(skills)}</span></div>'
            f'<div class="ctx-link" onclick="window.location=\'/memory\'"><span>Facts</span>'
            f'<span class="count">{len(facts)}</span></div>'
        )
        sidebar_foot = (
            f'<div class="sidebar-foot">'
            f'<div class="ctx-link" onclick="window.location=\'/settings\'">'
            f'<span>{icon("gear")} Settings</span>{icon("chevron-right")}</div></div>'
        )
        # Returns just the <main> inner fragment (targeted by the New-session
        # button's hx-target="main" hx-swap="innerHTML"), NOT a full layout()
        # document. Swapping a whole <!doctype> document into <body> only
        # worked via browser error-recovery; a fragment is what htmx expects.
        resp = HTMLResponse(f"""
        <div class="chat-layout">
            <div class="drawer-backdrop" onclick="toggleSidebar()"></div>
            <aside class="sidebar">
                <div class="sidebar-brand">
                    <div class="app-name">{icon('cpu-fill')} Cortex</div>
                    <div class="model-name">New Chat</div>
                </div>
                <div class="sidebar-section-label">Sessions
                    <button class="btn-icon" title="New session" hx-post="/chat/new"
                            hx-target="main" hx-swap="innerHTML">{icon('plus-lg')}</button>
                </div>
                <div class="sidebar-body">{sidebar_items}</div>
                <div class="sidebar-section-label">Context</div>
                <div class="sidebar-body" style="padding-top:0">{ctx_html}</div>
                {sidebar_foot}
            </aside>
            <div class="chat-main">
                <div class="chat-header">
                    <button class="drawer-toggle" onclick="toggleSidebar()" aria-label="Sessions">{icon('list')}</button>
                    <div class="sess-head">
                        <div class="sess-name">New Chat</div>
                        <div class="sess-status"><span class="status-dot"></span><span class="status-label">New</span></div>
                    </div>
                    <div class="mode-wrap">{_mode_pill_html(current_mode)}</div>
                    <button class="btn-icon" onclick="toggleBrowserPanel()" title="Browser">{icon('window')}</button>
                </div>
                <div id="messages" class="chat-messages">
                    <div class="messages-list">{empty("Send a message to start", "chat-dots")}</div>
                </div>
                <div id="browser-panel" class="browser-panel d-none">
                    <div class="browser-panel-head">
                        {icon('window')} <span>Browser</span>
                        <span id="browser-conn-status" style="color:var(--text-muted)">connecting…</span>
                        <span class="spacer"></span>
                        <span id="browser-control-badge"><span class="badge badge-success">Agent has control</span></span>
                        <button class="btn-sm" onclick="browserTakeControl()">Take control</button>
                        <button class="btn-sm" onclick="browserReturnControl()">Return control</button>
                        <button class="btn-icon" onclick="toggleBrowserPanel()" title="Close">{icon('x')}</button>
                    </div>
                    <img id="browser-frame" alt="Live browser view">
                </div>
                <div id="domain-banner" hx-get="/chat/pending" hx-trigger="load, every 3s"
                     hx-swap="innerHTML"></div>
                <div id="vault-banner" hx-get="/chat/vault-pending" hx-trigger="load, every 3s"
                     hx-swap="innerHTML"></div>
                <div id="approval-banner" hx-get="/chat/approval-pending" hx-trigger="load, every 3s"
                     hx-swap="innerHTML"></div>
                <div class="chat-input">
                    <form class="input-row" hx-post="/chat/send" hx-target=".messages-list"
                          hx-swap="beforeend" hx-on::after-request="this.elements['text'].value=''">
                        <input type="text" name="text" placeholder="Message Cortex…" autofocus>
                        <button type="submit" class="btn-send">{icon('send')} <span class="lbl">Send</span></button>
                    </form>
                </div>
            </div>
        </div>
        """)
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
        from cortex import kernel_client
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                await client.post("http://kernel:8103/set-mode",
                                  json={"sessionId": session_id, "mode": tier},
                                  headers=kernel_client.admin_headers())
        except Exception:
            pass

        return HTMLResponse(_mode_pill_html(tier))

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

    @r.get("/chat/pending")
    async def chat_pending(request: Request, user: str = Depends(require_user)):
        """Poll endpoint — returns pending domain requests as a banner."""
        session_id = request.cookies.get("session_id", "default")
        try:
            resp = httpx.get("http://kernel:8103/pending",
                             params={"session": session_id}, timeout=3.0)
            if resp.status_code == 200:
                pending = resp.json().get("pending", [])
                if not pending:
                    return HTMLResponse("")
                items = "".join(
                    f"""<span class="pending-domain">
                        {d}
                        <form hx-post="/chat/approve-domain" hx-target="#domain-banner"
                             hx-swap="innerHTML" style="display:inline">
                            <input type="hidden" name="domain" value="{d}">
                            <button type="submit" class="btn-approve">Approve</button>
                        </form>
                        <form hx-post="/chat/deny-domain" hx-target="#domain-banner"
                             hx-swap="innerHTML" style="display:inline">
                            <input type="hidden" name="domain" value="{d}">
                            <button type="submit" class="btn-deny">Deny</button>
                        </form>
                    </span>"""
                    for d in pending
                )
                return HTMLResponse(f"""<div id="domain-banner" class="domain-banner">
                    <span class="banner-icon">{icon('globe')}</span>
                    <span class="banner-text">Agent needs access to:</span> {items}
                </div>""")
        except Exception:
            pass
        return HTMLResponse("")

    @r.get("/chat/vault-pending")
    async def chat_vault_pending(request: Request, user: str = Depends(require_user)):
        """Poll endpoint — returns pending vault secret requests as a banner."""
        pending = await list_vault_pending()
        if not pending:
            return HTMLResponse("")
        items = "".join(
            f"""<span class="pending-domain">
                <b>{h(r['name'])}</b>{f" — {h(r['reason'])}" if r.get('reason') else ""}
                <a href="/settings#vault" class="btn-approve" style="text-decoration:none">Add in Settings</a>
                <form hx-post="/chat/dismiss-vault-request" hx-target="#vault-banner"
                     hx-swap="innerHTML" style="display:inline">
                    <input type="hidden" name="id" value="{h(r['id'])}">
                    <button type="submit" class="btn-deny">Dismiss</button>
                </form>
            </span>"""
            for r in pending
        )
        return HTMLResponse(f"""<div id="vault-banner" class="domain-banner">
            <span class="banner-icon">{icon('key')}</span>
            <span class="banner-text">Cortex needs a secret to build a skill:</span> {items}
        </div>""")

    @r.post("/chat/dismiss-vault-request")
    async def chat_dismiss_vault(request: Request, user: str = Depends(require_user)):
        from cortex.vault.requests import dismiss
        form = await request.form()
        if form.get("id"):
            dismiss(form.get("id"))
        return HTMLResponse("")

    @r.get("/chat/approval-pending")
    async def chat_approval_pending(request: Request, user: str = Depends(require_user)):
        """Poll endpoint — returns this session's pending ask-once approval requests,
        plus already-approved capabilities with a Revoke control, as a banner."""
        from cortex import approvals
        session_id = request.cookies.get("session_id", "default")
        pending = approvals.list_pending(session_id)
        approved = approvals.list_approved(session_id)
        if not pending and not approved:
            return HTMLResponse("")
        pending_items = "".join(
            f"""<span class="pending-domain">
                <b>{h(p['capability'])}</b>{f" — {h(p['detail'])}" if p.get('detail') else ""}
                <form hx-post="/chat/approve-capability" hx-target="#approval-banner"
                     hx-swap="innerHTML" style="display:inline">
                    <input type="hidden" name="capability" value="{h(p['capability'])}">
                    <button type="submit" class="btn-approve">Approve</button>
                </form>
                <form hx-post="/chat/deny-capability" hx-target="#approval-banner"
                     hx-swap="innerHTML" style="display:inline">
                    <input type="hidden" name="capability" value="{h(p['capability'])}">
                    <button type="submit" class="btn-deny">Deny</button>
                </form>
            </span>"""
            for p in pending
        )
        approved_items = "".join(
            f"""<span class="pending-domain">
                <b>{h(c)}</b> — approved
                <form hx-post="/chat/revoke-capability" hx-target="#approval-banner"
                     hx-swap="innerHTML" style="display:inline">
                    <input type="hidden" name="capability" value="{h(c)}">
                    <button type="submit" class="btn-deny">Revoke</button>
                </form>
            </span>"""
            for c in approved
        )
        text = "Agent wants to use:" if pending else "Approved for this session:"
        return HTMLResponse(f"""<div id="approval-banner" class="domain-banner">
            <span class="banner-icon">{icon('shield-check')}</span>
            <span class="banner-text">{text}</span> {pending_items}{approved_items}
        </div>""")

    @r.post("/chat/approve-capability")
    async def chat_approve_capability(request: Request, user: str = Depends(require_user)):
        from cortex import approvals
        form = await request.form()
        capability = form.get("capability", "")
        session_id = request.cookies.get("session_id", "default")
        if capability:
            approvals.approve(session_id, capability)

        # Auto-resume: if the agent was blocked waiting for this approval,
        # re-send the last user message so it retries the tool call.
        # We detect "was blocked" by checking if the most recent tool
        # message contains the "Waiting for the user to approve" sentinel
        # that _ask_once_gate returns (the LLM paraphrases it in its own
        # response, so we check the tool result, not the assistant text).
        if session_id and capability:
            try:
                from cortex.agent.checkpointer import JsonCheckpointer
                cp = JsonCheckpointer()
                config = {"configurable": {"thread_id": session_id, "checkpoint_ns": ""}}
                tup = cp.get_tuple(config)
                if tup is not None:
                    msgs = tup.checkpoint.get("channel_values", {}).get("messages", []) or []
                    last_user_text = None
                    was_blocked = False
                    for m in reversed(msgs):
                        from langchain_core.messages import HumanMessage, ToolMessage
                        if isinstance(m, ToolMessage) and "Waiting for the user to approve" in (m.content or ""):
                            was_blocked = True
                        elif isinstance(m, HumanMessage) and was_blocked:
                            last_user_text = m.content
                            break
                    if was_blocked and last_user_text:
                        from cortex.web.templates import h as _h
                        safe_text = _h(last_user_text)
                        return HTMLResponse(f"""<form hx-post="/chat/send" hx-target=".messages-list"
                              hx-swap="beforeend" hx-trigger="load" style="display:none">
                            <input type="hidden" name="text" value="{safe_text}">
                        </form>""")
            except Exception:
                pass

        return HTMLResponse("")

    @r.post("/chat/deny-capability")
    async def chat_deny_capability(request: Request, user: str = Depends(require_user)):
        from cortex import approvals
        form = await request.form()
        capability = form.get("capability", "")
        session_id = request.cookies.get("session_id", "default")
        if capability:
            approvals.deny(session_id, capability)
        return HTMLResponse("")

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
        from cortex import kernel_client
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
        return HTMLResponse("")

    @r.post("/chat/deny-domain")
    async def chat_deny_domain(request: Request, user: str = Depends(require_user)):
        from cortex import kernel_client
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
        return HTMLResponse("")

    @r.post("/chat/send")
    async def chat_send(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        text = form.get("text", "")
        session_id = request.cookies.get("session_id", "")

        if not text.strip():
            return ""

        # Create session if needed
        existing = get_session(user, session_id) if session_id else None
        if not existing:
            session_id = create_session(user, "New Chat")
        mode = get_mode(session_id)

        # Per-session model override
        model_override = (form.get("model") or "").strip()
        if model_override:
            set_session_model(user, session_id, model_override)

        clear_session_events(user, session_id)
        stream_id = uuid.uuid4().hex[:12]
        set_session_stream_id(user, session_id, stream_id)

        # Sync mode to kernel so the egress proxy knows this session's tier.
        # The mode pill sets it via /chat/mode, but if that POST failed
        # (caught silently), kernel still sees "basic" and blocks non-allowlisted
        # domains. Syncing here on every message is the safety net.
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                await client.post("http://kernel:8103/set-mode",
                                  json={"sessionId": session_id, "mode": mode},
                                  headers=kernel_client.admin_headers())
        except Exception:
            pass

        # If the agent is already running for this session, queue the message
        # as a follow-up rather than starting a second concurrent run. The
        # agent loop checks its follow-up queue at run-end and processes any
        # waiting messages as a new turn. This prevents the human-agent-human-
        # agent anti-pattern where both parties block each other.
        from cortex.steering import steer
        is_running = has_running_agent(session_id)
        if is_running:
            steer(session_id, text.strip())
            # Show the user's message so they see it was queued for steering
            user_msg_html = message(h(text), role="user",
                                    ts=datetime.now(timezone.utc).isoformat())
            waiting_html = f'<div class="thinking-indicator">{icon("arrow-repeat")} Queued — agent will respond shortly…</div>'
            return HTMLResponse(user_msg_html + waiting_html)

        clear_session_events(user, session_id)

        # Start agent in background
        agent = get_agent()
        asyncio.create_task(agent._process_message({
            "user": user, "text": text, "mode": mode,
            "session_id": session_id, "stream_id": stream_id,
        }))

        # Return user message + SSE div immediately
        user_msg_html = message(h(text), role="user",
                                ts=datetime.now(timezone.utc).isoformat())
        stream_html = f"""<div hx-ext="sse"
            sse-connect="/chat/stream?stream_id={stream_id}"
            sse-swap="done" hx-swap="outerHTML">
            <div sse-swap="tool_start" hx-swap="beforeend"></div>
            <div sse-swap="tool_end" hx-swap="beforeend"></div>
            <div class="thinking-indicator">{icon('arrow-repeat')} Cortex is working…</div>
            <div id="response-stream" sse-swap="response_chunk" hx-swap="beforeend"></div>
        </div>"""
        resp = HTMLResponse(user_msg_html + stream_html)
        resp.set_cookie(key="session_id", value=session_id)
        return resp

    @r.get("/chat/stream")
    async def chat_stream(stream_id: str):
        """SSE endpoint — streams agent tool calls and response chunks in real-time."""
        queue = get_event_queue(stream_id)

        async def gen():
            # NOTE: deliberately no `finally: remove_event_queue(...)` here.
            # This generator ends on client disconnect too (e.g. navigating
            # away from the chat), and destroying the queue then would kill an
            # in-progress run's stream so returning to the page couldn't resume
            # it. The agent run owns the queue's lifetime and removes it when it
            # finishes -- see _process_message's finally.
            while True:
                event_type, payload = await queue.get()
                if event_type == "done":
                    html = message(payload, role="assistant",
                                  ts=datetime.now(timezone.utc).isoformat())
                    yield f"event: done\ndata: {html.replace(chr(10), '')}\n\n"
                    break
                elif event_type == "tool_start":
                    yield f"event: tool_start\ndata: {payload.replace(chr(10), '')}\n\n"
                elif event_type == "tool_end":
                    yield f"event: tool_end\ndata: {payload.replace(chr(10), '')}\n\n"
                elif event_type == "session_renamed":
                    yield f"event: session_renamed\ndata: {payload}\n\n"
                elif event_type == "response_chunk":
                    yield f"event: response_chunk\ndata: {payload}\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream")

    @r.get("/chat/active")
    async def chat_active(session_id: str = ""):
        """Return 'true' if a run is currently active for this session, else 'false'."""
        if not session_id:
            return "false"
        active = has_event_queue(session_id)
        return "true" if active else "false"

    @r.post("/chat/steer")
    async def chat_steer(request: Request, user: str = Depends(require_user)):
        """Inject a mid-run steering message into the running agent's session.

        The message is queued and delivered after the current tool finishes,
        before the next LLM call — letting the user interrupt and redirect
        the agent without waiting for the current operation to complete.
        """
        form = await request.form()
        text = form.get("text", "")
        session_id = request.cookies.get("session_id", "")
        if not text.strip() or not session_id:
            return HTMLResponse("")
        from cortex.steering import steer
        steer(session_id, text.strip())
        return HTMLResponse("")

    @r.post("/chat/stop")
    async def chat_stop(request: Request, user: str = Depends(require_user)):
        """Force-stop the running agent for this session."""
        session_id = request.cookies.get("session_id", "")
        if not session_id:
            return HTMLResponse("")
        from cortex.steering import set_stopping
        set_stopping(session_id)
        return HTMLResponse("")

    return r


router = make_router()
