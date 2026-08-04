"""FastAPI app — web UI routes. GitHub Primer dark theme."""

import hashlib
import os
import json
import asyncio
import re
from pathlib import Path

from fastapi import APIRouter, Request, HTTPException, Depends, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from cortex.auth import init as auth_init, verify as verify_password, create_token, verify_token
from cortex.config import load as load_config, save as save_config
from cortex.tools import discover as discover_tools, execute as execute_tool, discover_async as discover_tools_async
from cortex.mode import get_mode, set_mode
from cortex.memory import (get_facts, list_sessions,
                          create_session, delete_session, delete_fact,
                          rename_session, touch_session, get_session_events,
                          clear_session_events)
from cortex.agent.messages import load_thread_messages
from cortex import kernel_client
from cortex.scheduler import get_tasks, add_task, remove_task, pause_task, resume_task, run_now
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.components import message, empty, tool_call, relative_time, icon
from cortex.agent import list_ollama_models, get_model_context_length, output_token_tiers

router = APIRouter()


def _session_item_html(sid: str, title: str, rel: str, active: bool) -> str:
    """Sidebar session row. Shared by chat_page() and chat_rename() so the
    two copies of this markup can't drift out of sync with each other."""
    sid, title = h(sid), h(title)
    active_cls = "active" if active else ""
    return f"""<div class="session-item {active_cls}" id="session-{sid}" onclick="window.location='/chat?session={sid}'" style="cursor:pointer">
        <div class="session-title-edit" id="title-{sid}">
            <div class="title">{title}</div>
        </div>
        <form id="rename-form-{sid}" class="d-none" hx-post="/chat/rename" hx-target="#session-{sid}" hx-swap="outerHTML">
            <input type="hidden" name="session_id" value="{sid}">
            <input type="text" name="title" value="{title}" autofocus style="width:100%;padding:2px 4px;font-size:13px;background:var(--bg-primary);color:var(--text-primary);border:1px solid var(--border);border-radius:4px"
                onkeydown="if(event.key==='Enter'){{this.form.requestSubmit();event.stopPropagation();}}if(event.key==='Escape'){{hideRenameForm('{sid}');event.stopPropagation();}}" onclick="event.stopPropagation()">
        </form>
        <div class="session-item-actions">
            <span class="meta">{rel}</span>
            <button type="button" class="btn-icon-session" title="Rename" onclick="event.stopPropagation();showRenameForm('{sid}')">{icon('pencil')}</button>
            <form hx-post="/chat/delete-session" hx-target="#session-{sid}" hx-swap="delete" hx-confirm="Delete this session?" style="display:inline" onclick="event.stopPropagation()">
                <input type="hidden" name="session_id" value="{sid}">
                <button type="submit" class="btn-icon-session" title="Delete session">{icon('x')}</button>
            </form>
        </div>
    </div>"""


async def get_user(request: Request) -> str | None:
    token = request.cookies.get("token")
    if token and verify_token(token):
        return "user"
    return None


async def require_user(user: str | None = Depends(get_user)) -> str:
    if not user:
        raise HTTPException(status_code=303)
    return user


_agent_loop = None


def get_agent():
    global _agent_loop
    if _agent_loop is None:
        from cortex.agent import AgentLoop
        _agent_loop = AgentLoop()
    return _agent_loop


# ── Login ─────────────────────────────────────────────────────────────────────

@router.get("/login")
async def login_page(request: Request):
    if await get_user(request):
        return RedirectResponse("/chat", status_code=303)
    auth_file = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data")) / "auth.json"
    generated_pwd = ""
    if auth_file.exists():
        try:
            data = json.loads(auth_file.read_text())
            generated_pwd = data.get("_generated_password", "")
        except Exception:
            pass
    first_boot_html = f"""
    <div style="background:#1c2128;border:1px solid #30363d;border-radius:6px;padding:12px 16px;margin-bottom:16px">
        <div style="font-size:13px;font-weight:600;color:#e6edf3">First boot</div>
        <div style="font-size:12px;color:#8b949e;margin-top:4px">Your admin password: <code style="background:#161b22;padding:2px 6px;border-radius:4px;font-size:11px">{h(generated_pwd)}</code></div>
    </div>""" if generated_pwd else ""

    return HTMLResponse(layout("Login", f"""
    <div style="max-width:380px;margin:100px auto;padding:0 16px">
        <div style="text-align:center;margin-bottom:32px">
            <div style="font-size:32px;margin-bottom:8px;color:#1f6feb">{icon('cpu-fill')}</div>
            <h1 style="font-size:20px;font-weight:600;margin:0 0 4px;color:#c9d1d9">Cortex</h1>
            <p style="font-size:13px;color:#8b949e;margin:0">Autonomous agent</p>
        </div>
        {first_boot_html}
        <div style="background:#161b22;border:1px solid #30363d;border-radius:6px;padding:24px">
            <form hx-post="/login" hx-target="body" hx-push-url="true">
                <div class="form-control">
                    <label>Password</label>
                    <input type="password" name="password" placeholder="Enter your password" required autofocus>
                </div>
                <button type="submit" class="btn btn-primary" style="width:100%">Sign in</button>
            </form>
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS))


@router.post("/login")
async def login_post(request: Request):
    form = await request.form()
    password = form.get("password", "")
    if verify_password(password):
        token = create_token()
        resp = RedirectResponse("/chat", status_code=303)
        resp.set_cookie("token", token, httponly=True, max_age=86400, samesite="lax")
        return resp
    return HTMLResponse(layout("Login", """
    <div style="max-width:380px;margin:100px auto;padding:0 16px">
        <div style="text-align:center;margin-bottom:32px">
            <div style="font-size:32px;margin-bottom:8px;color:#1f6feb">{icon('cpu-fill')}</div>
            <h1 style="font-size:20px;font-weight:600;margin:0 0 4px;color:#c9d1d9">Cortex</h1>
            <p style="font-size:13px;color:#8b949e;margin:0">Autonomous agent</p>
        </div>
        <div style="background:#3d1c1c;border:1px solid #f8514960;border-radius:4px;padding:12px 16px;margin-bottom:16px;color:#f85149;font-size:13px">
            Invalid password
        </div>
        <div style="background:#161b22;border:1px solid #30363d;border-radius:6px;padding:24px">
            <form hx-post="/login" hx-target="body" hx-push-url="true">
                <div class="form-control">
                    <label>Password</label>
                    <input type="password" name="password" placeholder="Enter your password" required autofocus>
                </div>
                <button type="submit" class="btn btn-primary" style="width:100%">Sign in</button>
            </form>
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS))


@router.get("/logout")
async def logout():
    resp = RedirectResponse("/login", status_code=303)
    resp.delete_cookie("token")
    return resp


# ── Chat ───────────────────────────────────────────────────────────────────────

@router.get("/chat")
async def chat_page(request: Request, user: str = Depends(require_user)):
    # get_mode() returns the combined "chat" | "cowork-ask" | "cowork-full" —
    # get_access_mode() alone only ever returns "chat"/"cowork" and can never
    # match the "cowork-ask"/"cowork-full" comparisons below, which left the
    # mode pill showing nothing selected after Cowork was chosen and the page
    # reloaded (e.g. a fresh /chat load, or starting a new session).
    current_mode = get_mode()
    session_id = request.query_params.get("session", request.cookies.get("session_id", ""))
    config = load_config()
    default_model_name = config.get("model", {}).get("name", "deepseek-v4-flash")
    thinking = (config.get("model", {}).get("thinking", "high") or "high").lower()
    # This session's own pinned model (if the picker was ever used here) wins
    # over the global default — picking a model is per-session, not global.
    from cortex.memory import get_session_model
    model_name = (session_id and get_session_model(user, session_id)) or default_model_name
    # Model picker (live Ollama Cloud list)
    available = list_ollama_models()
    if model_name not in available:
        available = sorted(set([model_name, *available]))
    model_opts = "".join(
        f'<option value="{h(m)}"{" selected" if m == model_name else ""}>{h(m)}</option>'
        for m in available
    )

    # Sessions + current title (for the header bar)
    sessions = list_sessions(user)
    current_title = "New Chat"
    for s in sessions:
        if s["id"] == session_id:
            current_title = s.get("title", "New Chat")
            break

    # --- Sidebar: Sessions ---
    sidebar_items = ""
    for s in sessions:
        sidebar_items += _session_item_html(
            s["id"], s["title"], relative_time(s.get("updated")), s["id"] == session_id)
    if not sidebar_items:
        sidebar_items = '<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:13px">No sessions yet</div>'

    # --- Sidebar: Context (plain list, no icons per spec) + Settings foot ---
    from cortex.skills.registry import list_active as list_active_skills
    skills = list_active_skills()
    facts = get_facts(user)
    ctx_html = f"""
        <div class="ctx-link" onclick="window.location='/memory'"><span>Memory</span></div>
        <div class="ctx-link" onclick="window.location='/skills'"><span>Skills</span><span class="count">{len(skills)}</span></div>
        <div class="ctx-link" onclick="window.location='/memory'"><span>Facts</span><span class="count">{len(facts)}</span></div>"""
    sidebar_foot = (f'<div class="sidebar-foot"><div class="ctx-link" onclick="window.location=\'/settings\'">'
                    f'<span>{icon("gear")} Settings</span>{icon("chevron-right")}</div></div>')

    # --- Messages (left-border + label, tool calls as terse log blocks) ---
    messages_html = ""
    if session_id:
        msgs = load_thread_messages(session_id)
        for m in msgs:
            role = m.get("role", "user")
            if role == "user":
                messages_html += message(h(m.get("content", "")), role="user", ts=m.get("ts"))
            elif role == "assistant":
                messages_html += message(m.get("content", ""), role="assistant", ts=m.get("ts"))
            elif role == "error":
                messages_html += message(m.get("content", ""), role="error")
            elif role == "tool":
                messages_html += tool_call(m.get("tool_name", "tool"), status="done",
                                           args=m.get("args", {}), result=m.get("result", ""),
                                           duration=m.get("duration"))
            elif role == "tool_start":
                # legacy fallback (older checkpoints with separate tool_start)
                messages_html += tool_call(m.get("tool_name", "tool"), status="done", args=m.get("args", {}))
    if not messages_html:
        messages_html = empty("Send a message to start", "chat-dots")

    # --- Mode pill (in the header bar) ---
    mode_chat_active = "active" if current_mode == "chat" else ""
    mode_ask_active = "active" if current_mode == "cowork-ask" else ""
    mode_full_active = "active" if current_mode == "cowork-full" else ""
    mode_hint = {
        "chat": "Chat — web search, fetch, calculator only",
        "cowork-ask": "Cowork Ask — workspace + browser, proxy enforced, request domains as needed",
        "cowork-full": "Cowork Full — direct internet, container is sandbox",
    }.get(current_mode, "")

    mode_pill_html = f"""<div id="mode-pill" class="mode-pill">
        <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
            <input type="hidden" name="mode" value="chat">
            <button type="button" class="{mode_chat_active}" onclick="this.closest('form').requestSubmit()">{icon('lock')}<span class="lbl"> Chat</span></button>
        </form>
        <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
            <input type="hidden" name="mode" value="cowork-ask">
            <button type="button" class="{mode_ask_active}" onclick="this.closest('form').requestSubmit()">{icon('globe')}<span class="lbl"> Cowork Ask</span></button>
        </form>
        <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
            <input type="hidden" name="mode" value="cowork-full">
            <button type="button" class="{mode_full_active}" onclick="this.closest('form').requestSubmit()">{icon('robot')}<span class="lbl"> Cowork Full</span></button>
        </form>
    </div>"""

    return HTMLResponse(layout("Chat", f"""
    <div class="chat-layout">
        <div class="drawer-backdrop" onclick="toggleSidebar()"></div>
        <aside class="sidebar">
            <div class="sidebar-brand">
                <div class="app-name">{icon('cpu-fill')} Cortex</div>
                <div class="model-name">{h(model_name)} <span class="think-badge">{icon('brain')} {h(thinking)}</span></div>
            </div>
            <div class="sidebar-section-label">Sessions
                <button class="btn-icon" title="New session" hx-post="/chat/new" hx-target="body" hx-swap="outerHTML">{icon('plus-lg')}</button>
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
                <div class="mode-wrap">{mode_pill_html}</div>
                <button class="btn-icon" onclick="toggleBrowserPanel()" title="Browser">{icon('window')}</button>
            </div>
            <div id="messages" class="chat-messages">
                <div class="messages-list">{messages_html}</div>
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
                <img id="browser-frame" alt="Live browser view — nothing open yet">
            </div>
            <div id="domain-banner" hx-get="/chat/pending" hx-trigger="load, every 3s" hx-swap="innerHTML"></div>
            <div id="vault-banner" hx-get="/chat/vault-pending" hx-trigger="load, every 3s" hx-swap="innerHTML"></div>
            <div class="chat-input">
                <form class="input-row" hx-post="/chat/send" hx-target=".messages-list" hx-swap="beforeend"
                      hx-on::after-request="this.elements['text'].value=''">
                    <select name="model" class="model-select" title="Model for this message">{model_opts}</select>
                    <input type="text" name="text" placeholder="Message Cortex…" autofocus>
                    <button type="submit" class="btn-send">{icon('send')} <span class="lbl">Send</span></button>
                </form>
                <div class="mode-hint">{mode_hint}</div>
            </div>
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))


@router.post("/chat/new")
async def chat_new(request: Request, user: str = Depends(require_user)):
    session_id = create_session(user, "New Chat")
    resp = RedirectResponse(url=f"/chat?session={session_id}", status_code=303)
    resp.set_cookie(key="session_id", value=session_id)
    return resp


@router.post("/chat/rename")
async def chat_rename(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    session_id = form.get("session_id", "")
    new_title = form.get("title", "").strip()
    if session_id and new_title:
        rename_session(user, session_id, new_title)
    # Return the updated session item HTML
    sessions = list_sessions(user)
    current_session_id = request.cookies.get("session_id", "")
    for s in sessions:
        if s["id"] == session_id:
            is_active = session_id == current_session_id
            return HTMLResponse(_session_item_html(
                s["id"], new_title, relative_time(s.get("updated")), is_active))
    return HTMLResponse("")


@router.post("/chat/delete-session")
async def chat_delete_session(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    session_id = form.get("session_id", "")
    if session_id:
        delete_session(user, session_id)
    return HTMLResponse("")


@router.post("/chat/mode")
async def chat_mode(request: Request, user: str = Depends(require_user)):
    import httpx
    form = await request.form()
    raw = form.get("mode", "chat")
    session_id = request.cookies.get("session_id", "default")
    if raw == "cowork-ask":
        set_mode("cowork", "ask")
        access, egress = "cowork", "ask"
        proxy_mode = "ask"
    elif raw == "cowork-full":
        set_mode("cowork", "full")
        access, egress = "cowork", "full"
        proxy_mode = "full"
    else:
        set_mode("chat", "chat")
        access, egress = "chat", "chat"
        proxy_mode = "chat"
    chat_active = "active" if access == "chat" else ""
    ask_active = "active" if egress == "ask" else ""
    full_active = "active" if egress == "full" else ""
    from cortex import kernel_client
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            await client.post("http://kernel:8103/set-mode",
                               json={"sessionId": session_id, "mode": proxy_mode},
                               headers=kernel_client.admin_headers())
    except Exception:
        pass
    return HTMLResponse(f"""<div id="mode-pill" class="mode-pill">
        <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
            <input type="hidden" name="mode" value="chat">
            <button type="button" class="{chat_active}" onclick="this.form.requestSubmit()">{icon('lock')}<span class="lbl"> Chat</span></button>
        </form>
        <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
            <input type="hidden" name="mode" value="cowork-ask">
            <button type="button" class="{ask_active}" onclick="this.form.requestSubmit()">{icon('globe')}<span class="lbl"> Cowork Ask</span></button>
        </form>
        <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
            <input type="hidden" name="mode" value="cowork-full">
            <button type="button" class="{full_active}" onclick="this.form.requestSubmit()">{icon('robot')}<span class="lbl"> Cowork Full</span></button>
        </form>
    </div>""")


@router.get("/chat/pending")
async def chat_pending(request: Request, user: str = Depends(require_user)):
    """Poll endpoint — returns pending domains for the current session as an HTML banner."""
    import httpx
    session_id = request.cookies.get("session_id", "default")
    try:
        resp = httpx.get(
            "http://kernel:8103/pending",
            params={"session": session_id},
            timeout=3.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            pending = data.get("pending", [])
            if not pending:
                return HTMLResponse("")
            items = "".join(
                f"""<span class="pending-domain">
                    {d}
                    <form hx-post="/chat/approve-domain" hx-target="#domain-banner" hx-swap="innerHTML"
                         style="display:inline">
                        <input type="hidden" name="domain" value="{d}">
                        <button type="submit" class="btn-approve">Approve</button>
                    </form>
                    <form hx-post="/chat/deny-domain" hx-target="#domain-banner" hx-swap="innerHTML"
                         style="display:inline">
                        <input type="hidden" name="domain" value="{d}">
                        <button type="submit" class="btn-deny">Deny</button>
                    </form>
                </span>"""
                for d in pending
            )
            return HTMLResponse(f"""<div id="domain-banner" class="domain-banner">
                <span class="banner-icon">{icon('globe')}</span>
                <span class="banner-text">Agent needs access to:</span>
                {items}
            </div>""")
    except Exception:
        pass
    return HTMLResponse("")


@router.get("/chat/vault-pending")
async def chat_vault_pending(request: Request, user: str = Depends(require_user)):
    """Poll endpoint — returns pending secret requests as an HTML banner."""
    from cortex.vault.requests import list_pending

    pending = await list_pending()
    if not pending:
        return HTMLResponse("")
    items = "".join(
        f"""<span class="pending-domain">
            <b>{h(r['name'])}</b>{f" — {h(r['reason'])}" if r.get('reason') else ""}
            <a href="/settings#vault" class="btn-approve" style="text-decoration:none">Add in Settings</a>
            <form hx-post="/chat/dismiss-vault-request" hx-target="#vault-banner" hx-swap="innerHTML"
                 style="display:inline">
                <input type="hidden" name="id" value="{h(r['id'])}">
                <button type="submit" class="btn-deny">Dismiss</button>
            </form>
        </span>"""
        for r in pending
    )
    return HTMLResponse(f"""<div id="vault-banner" class="domain-banner">
        <span class="banner-icon">{icon('key')}</span>
        <span class="banner-text">Cortex needs a secret to build a skill:</span>
        {items}
    </div>""")


@router.post("/chat/dismiss-vault-request")
async def chat_dismiss_vault_request(request: Request, user: str = Depends(require_user)):
    from cortex.vault.requests import dismiss

    form = await request.form()
    req_id = form.get("id", "")
    if req_id:
        dismiss(req_id)
    return HTMLResponse("")


@router.post("/chat/approve-domain")
async def chat_approve_domain(request: Request, user: str = Depends(require_user)):
    import httpx
    from cortex import kernel_client
    form = await request.form()
    domain = form.get("domain", "")
    session_id = request.cookies.get("session_id", "default")
    if not domain:
        return HTMLResponse("")
    try:
        httpx.post(
            "http://kernel:8103/approve-domain",
            json={"sessionId": session_id, "domain": domain},
            headers=kernel_client.admin_headers(),
            timeout=3.0,
        )
    except Exception:
        pass
    return HTMLResponse("")


@router.post("/chat/deny-domain")
async def chat_deny_domain(request: Request, user: str = Depends(require_user)):
    import httpx
    from cortex import kernel_client
    form = await request.form()
    domain = form.get("domain", "")
    session_id = request.cookies.get("session_id", "default")
    if not domain:
        return HTMLResponse("")
    try:
        httpx.post(
            "http://kernel:8103/deny-domain",
            json={"sessionId": session_id, "domain": domain},
            headers=kernel_client.admin_headers(),
            timeout=3.0,
        )
    except Exception:
        pass
    return HTMLResponse("")


@router.post("/chat/send")
async def chat_send(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    text = form.get("text", "")
    mode = get_mode()
    session_id = request.cookies.get("session_id", "")

    if not text.strip():
        return ""

    # Validate session_id — if missing or invalid, create a new session
    from cortex.memory import get_session, set_session_model
    existing = get_session(user, session_id) if session_id else None
    if not existing:
        session_id = create_session(user, "New Chat")

    # Per-session model override (from the chat model picker). Pinned to this
    # session only — never touches config.toml's global default model, so
    # picking a model for one conversation can't change what every other
    # session (or a fresh one) starts with.
    model_override = (form.get("model") or "").strip()
    if model_override:
        set_session_model(user, session_id, model_override)

    # Clear any previous live events for this session
    clear_session_events(user, session_id)

    # Generate a unique stream_id for this run so concurrent runs on the same
    # session get independent SSE streams (non-blocking chat).
    import uuid as _uuid
    stream_id = _uuid.uuid4().hex[:12]

    # NOTE: ordinary interactive chat is deliberately NOT recorded in the task
    # ledger — that ledger is "autonomous work to review" (background_task,
    # scheduled runs, heartbeat), not a duplicate of chat history the user
    # already sees live in this same conversation. _process_message()'s
    # update_task_status() calls no-op safely when there's no matching ledger
    # entry, so interactive runs just don't show up on /tasks.

    # Start the agent run in background — it will push events to the SSE queue
    agent = get_agent()
    asyncio.create_task(agent._process_message({
        "user": user, "text": text, "mode": mode, "session_id": session_id,
        "stream_id": stream_id,
        # Not passed explicitly — _process_message resolves this session's
        # pinned model (just set above, if any) on its own.
    }))

    # Return user message + SSE streaming div immediately
    from datetime import datetime, timezone
    user_msg_html = message(h(text), role="user", ts=datetime.now(timezone.utc).isoformat())
    stream_html = f"""<div hx-ext="sse" sse-connect="/chat/stream?stream_id={stream_id}" sse-swap="done" hx-swap="outerHTML">
    <div sse-swap="tool_start" hx-swap="beforeend"></div>
    <div sse-swap="tool_end" hx-swap="beforeend"></div>
    <div class="thinking-indicator">{icon('arrow-repeat')} Cortex is working…</div>
    <div id="response-stream" sse-swap="response_chunk" hx-swap="beforeend"></div>
</div>"""

    resp = HTMLResponse(user_msg_html + stream_html)
    resp.set_cookie(key="session_id", value=session_id)
    return resp


@router.get("/chat/stream")
async def chat_stream(stream_id: str):
    """SSE endpoint — streams agent events (tool calls, response chunks) in real-time.

    Uses a unique stream_id per run so concurrent runs on the same session
    get independent SSE streams.
    """
    from cortex.agent import get_event_queue, remove_event_queue

    queue = get_event_queue(stream_id)

    async def event_generator():
        try:
            while True:
                event_type, payload = await queue.get()
                if event_type == "done":
                    # Send the final assistant response as HTML - replaces the SSE div
                    content = payload
                    from datetime import datetime, timezone
                    html = message(content, role="assistant", ts=datetime.now(timezone.utc).isoformat())
                    # SSE data must not contain raw newlines; replace with empty string
                    html_flat = html.replace("\n", "")
                    yield f"event: done\ndata: {html_flat}\n\n"
                    break
                elif event_type == "tool_start":
                    payload_flat = payload.replace("\n", "")
                    yield f"event: tool_start\ndata: {payload_flat}\n\n"
                elif event_type == "tool_end":
                    payload_flat = payload.replace("\n", "")
                    yield f"event: tool_end\ndata: {payload_flat}\n\n"
                elif event_type == "response_chunk":
                    yield f"event: response_chunk\ndata: {payload}\n\n"
        finally:
            remove_event_queue(stream_id)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


# ── Browser (supervised, human-in-the-loop) ─────────────────────────────────────

_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$")  # no leading '-' (flag-injection)


def _valid_session_id(sid: str) -> bool:
    return bool(_SESSION_ID_RE.match(sid or ""))


def _same_origin(websocket: WebSocket) -> bool:
    """Reject cross-site WebSocket connections (CSWSH): browsers don't apply
    CORS/SOP to WebSocket handshakes the way they do to fetch/XHR, and the
    cookie alone isn't enough — a malicious page can still open a WS to us
    and ride the browser's ambient cookie. Compare Origin to Host ourselves."""
    origin = websocket.headers.get("origin", "")
    host = websocket.headers.get("host", "")
    if not origin or not host:
        return False
    from urllib.parse import urlparse
    return urlparse(origin).netloc == host


@router.websocket("/browser/ws")
async def browser_ws(websocket: WebSocket):
    """Proxy the client's WebSocket to agent-browser's own live-stream server.

    agent-browser's stream port is bound to localhost inside this container
    (not exposed by docker-compose), so this relays frames through the one
    port Cortex already exposes rather than opening a second one. Frames are
    passed through as-is (binary or text) — the exact wire format is
    agent-browser's own and is treated as opaque here.
    """
    import websockets as _ws_client
    from cortex.auth import verify_token
    from cortex.browser.session import ensure_stream, BrowserError

    if not _same_origin(websocket):
        await websocket.close(code=4403)
        return

    token = websocket.cookies.get("token")
    if not token or not verify_token(token):
        await websocket.close(code=4401)
        return

    session_id = websocket.query_params.get("session", "default")
    if not _valid_session_id(session_id):
        await websocket.close(code=4400)
        return
    await websocket.accept()

    try:
        status = await ensure_stream(session_id)
        port = status.get("port") or status.get("streamPort")
        if not port:
            await websocket.send_text(json.dumps({"error": "agent-browser did not report a stream port"}))
            await websocket.close()
            return
    except BrowserError as e:
        await websocket.send_text(json.dumps({"error": str(e)}))
        await websocket.close()
        return

    upstream_url = f"ws://127.0.0.1:{port}"
    try:
        async with _ws_client.connect(upstream_url) as upstream:
            async def pump_upstream_to_client():
                async for msg in upstream:
                    if isinstance(msg, bytes):
                        await websocket.send_bytes(msg)
                    else:
                        await websocket.send_text(msg)

            async def pump_client_to_upstream():
                while True:
                    msg = await websocket.receive()
                    if "bytes" in msg and msg["bytes"] is not None:
                        await upstream.send(msg["bytes"])
                    elif "text" in msg and msg["text"] is not None:
                        await upstream.send(msg["text"])

            done, pending = await asyncio.wait(
                [asyncio.ensure_future(pump_upstream_to_client()),
                 asyncio.ensure_future(pump_client_to_upstream())],
                return_when=asyncio.FIRST_COMPLETED,
            )
            for task in pending:
                task.cancel()
    except (WebSocketDisconnect, ConnectionError, OSError):
        pass
    except Exception:
        pass


@router.post("/browser/take-control")
async def browser_take_control(request: Request, user: str = Depends(require_user)):
    from cortex.browser.control import take
    form = await request.form()
    session_id = form.get("session_id") or request.cookies.get("session_id", "default")
    if not _valid_session_id(session_id):
        return HTMLResponse("", status_code=400)
    take(session_id)
    return HTMLResponse('<span class="badge badge-warning">You have control</span>')


@router.post("/browser/return-control")
async def browser_return_control(request: Request, user: str = Depends(require_user)):
    from cortex.browser.control import release
    form = await request.form()
    session_id = form.get("session_id") or request.cookies.get("session_id", "default")
    if not _valid_session_id(session_id):
        return HTMLResponse("", status_code=400)
    release(session_id)
    return HTMLResponse('<span class="badge badge-success">Agent has control</span>')


@router.post("/browser/input")
async def browser_input(request: Request, user: str = Depends(require_user)):
    """Forward one human input event into the shared browser context. Only
    honored while this session's take-control lock is held — otherwise a
    stray event from a stale panel can't fight the agent for control."""
    from cortex.browser.control import is_held
    from cortex.browser.session import mouse_click_at, keyboard_type, press_key, BrowserError

    body = await request.json()
    session_id = body.get("session_id") or request.cookies.get("session_id", "default")
    if not _valid_session_id(session_id):
        return HTMLResponse("", status_code=400)
    if not is_held(session_id):
        return HTMLResponse("", status_code=409)
    try:
        kind = body.get("type")
        if kind == "click":
            await mouse_click_at(session_id, float(body.get("x", 0)), float(body.get("y", 0)))
        elif kind == "type":
            await keyboard_type(session_id, body.get("text", ""))
        elif kind == "key":
            await press_key(session_id, body.get("key", ""))
    except BrowserError:
        pass
    return HTMLResponse("")


# ── Tools ─────────────────────────────────────────────────────────────────────

@router.get("/tools")
async def tools_page(request: Request, user: str = Depends(require_user)):
    tools = await discover_tools_async()

    rows = ""
    for t in tools:
        permission = t.get("permission", "cowork")
        # Mode: Chat = read-only tools, Cowork = full access tools
        perm_text = f"{icon('lock')} Chat" if permission == "chat" else f"{icon('robot')} Cowork"
        perm_cls = "badge badge-blue" if permission == "chat" else "badge badge-warning"
        source = t.get("_source", "custom")
        source_cls = {"builtin": "badge badge-success", "mcp": "badge badge-blue",
                     "skill": "badge badge-warning"}.get(source, "")
        rows += f"""<tr>
            <td><code style="font-size:12px">{h(t['name'])}</code></td>
            <td><span class="{perm_cls}">{perm_text}</span></td>
            <td style="color:#8b949e;font-size:12px">{h(t.get('description', '')[:80])}</td>
            <td><span class="{source_cls}">{h(source)}</span></td>
        </tr>"""

    return HTMLResponse(layout("Tools", f"""
    <div class="page-header">
        <h1>Tools</h1>
        <p>Tools available to the agent. {icon('lock')} Chat tools work in all modes. {icon('robot')} Cowork tools require Cowork mode (Ask or Full).</p>
    </div>
    <div class="page-content">
        <div class="page-section">
            <div class="table-container">
                <table>
                    <thead><tr><th>Name</th><th>Mode</th><th>Description</th><th>Source</th></tr></thead>
                    <tbody>{rows or '<tr><td colspan="4" style="text-align:center;color:#8b949e;padding:32px">No tools available</td></tr>'}</tbody>
                </table>
            </div>
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))


# ── Skills ────────────────────────────────────────────────────────────────────

def _diff_html(old: str, new: str) -> str:
    import difflib
    lines = list(difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm=""))
    if not lines:
        return "<div style='color:#8b949e;font-size:12px'>(no textual change)</div>"
    out = []
    for ln in lines:
        color = "#8b949e"
        if ln.startswith("+") and not ln.startswith("+++"):
            color = "#3fb950"
        elif ln.startswith("-") and not ln.startswith("---"):
            color = "#f85149"
        out.append(f'<span style="color:{color}">{h(ln)}</span>')
    return f'<pre style="font-size:12px;line-height:1.5;overflow-x:auto;background:var(--bg-primary);padding:12px;border-radius:6px;border:1px solid var(--border)">{"\n".join(out)}</pre>'


def _skill_files_html(p: dict, code_key: str, prompt_key: str, active_code_key: str, active_prompt_key: str) -> str:
    """Render a proposal's skill.py / SKILL.md as diffs (revision) or plain
    source (new skill) — whichever files are actually present."""
    blocks = []
    if p.get("has_code"):
        body = (_diff_html(p.get(active_code_key, ""), p[code_key])
                if p.get("diff_against") else
                f'<pre style="font-size:12px;line-height:1.5;overflow-x:auto;background:var(--bg-primary);padding:12px;border-radius:6px;border:1px solid var(--border)">{h(p[code_key])}</pre>')
        blocks.append(f'<div style="margin-top:8px"><div style="font-size:11px;color:#8b949e;margin-bottom:4px">skill.py</div>{body}</div>')
    if p.get("has_prompt"):
        body = (_diff_html(p.get(active_prompt_key, ""), p[prompt_key])
                if p.get("diff_against") else
                f'<pre style="font-size:12px;line-height:1.5;overflow-x:auto;background:var(--bg-primary);padding:12px;border-radius:6px;border:1px solid var(--border)">{h(p[prompt_key])}</pre>')
        blocks.append(f'<div style="margin-top:8px"><div style="font-size:11px;color:#8b949e;margin-bottom:4px">SKILL.md</div>{body}</div>')
    return "".join(blocks)


def _requires_html(requires: dict, undeclared: list[str]) -> str:
    secrets = ", ".join(requires.get("secrets", [])) or "(none declared)"
    config = ", ".join(c["name"] for c in requires.get("config", [])) or "(none declared)"
    warning = (f"""<div class="flash flash-error" style="margin:10px 0">
            {icon('exclamation-triangle')} Code calls _get_secret() for
            <b>{h(', '.join(undeclared))}</b> — not declared in REQUIRES. Review carefully before approving.
        </div>""" if undeclared else "")
    return (f'<div style="color:#8b949e;font-size:11px;margin-top:4px">secrets: {h(secrets)} · config: {h(config)}</div>'
            + warning)


def _active_skill_row_html(s: dict) -> str:
    from cortex.skills.registry import read_skill_files

    requires = s.get("requires", {})
    secrets = ", ".join(requires.get("secrets", [])) or "—"
    kind = " + ".join(f for f in ("skill.py", "SKILL.md") if f in s.get("files", {})) or "—"
    status = ('<span class="badge badge-danger" title="integrity check failed">integrity error</span>'
              if s.get("has_warning") else '<span class="badge badge-success">loaded</span>')

    config_schema = requires.get("config", [])
    config_values = s.get("config_values", {})
    config_html = ""
    if config_schema:
        rows = ""
        for c in config_schema:
            val = config_values.get(c["name"], c.get("default", ""))
            rows += f"""<div style="display:flex;gap:6px;align-items:center;margin-top:4px">
                <form hx-post="/skills/configure" hx-target="#active-skill-{h(s['name'])}" hx-swap="outerHTML" style="display:flex;gap:6px;align-items:center">
                    <input type="hidden" name="name" value="{h(s['name'])}">
                    <input type="hidden" name="key" value="{h(c['name'])}">
                    <label style="font-size:11px;color:#8b949e;min-width:110px">{h(c['name'])}</label>
                    <input type="text" name="value" value="{h(val)}" placeholder="{h(c.get('description', ''))}" style="font-size:11px;padding:3px 6px;flex:1">
                    <button type="submit" class="btn-sm">Set</button>
                </form>
            </div>"""
        config_html = f'<details style="margin-top:6px"><summary style="cursor:pointer;font-size:11px;color:#8b949e">config ({len(config_schema)})</summary>{rows}</details>'

    files_html = ""
    files_content = read_skill_files(s["name"]) or {}
    for fname in ("skill.py", "SKILL.md"):
        if fname in s.get("files", {}):
            files_html += f"""<details style="display:inline;margin-left:8px"><summary style="cursor:pointer;font-size:12px;display:inline">{fname}</summary>
                <pre style="font-size:11px;overflow-x:auto;max-width:480px;background:var(--bg-primary);padding:8px;border-radius:6px;border:1px solid var(--border)">{h(files_content.get(fname, ''))}</pre>
            </details>"""

    return f"""<tr id="active-skill-{h(s['name'])}">
        <td><code style="font-size:12px">{h(s['name'])}</code></td>
        <td>v{s.get('version', 1)}</td>
        <td style="font-size:11px;color:#8b949e">{h(kind)}</td>
        <td style="font-size:12px;color:#8b949e">{h(secrets)}{config_html}</td>
        <td>{status}</td>
        <td style="font-size:12px;color:#8b949e">{h(relative_time(s.get('approved_at')))}</td>
        <td style="white-space:nowrap">
            {files_html}
            <form hx-post="/skills/deactivate" hx-target="#active-skill-{h(s['name'])}" hx-swap="delete"
                  hx-confirm="Deactivate {h(s['name'])}? The agent can propose it again later."
                  style="display:inline;margin-left:8px">
                <input type="hidden" name="name" value="{h(s['name'])}">
                <button type="submit" class="btn-destroy btn-sm">Deactivate</button>
            </form>
        </td>
    </tr>"""


@router.get("/skills")
async def skills_page(request: Request, user: str = Depends(require_user)):
    from cortex.skills.registry import list_active, list_pending, list_rejected, get_pending

    pending_html = ""
    for stub in list_pending():
        p = get_pending(stub["id"])
        if p is None:
            continue
        tools_meta = p.get("tools_meta", [])
        tools_badges = "".join(f'<span class="badge" style="margin-left:4px">{h(t["name"])} · {h(t["permission"])}</span>' for t in tools_meta)
        pending_html += f"""<div class="card-box" style="max-width:100%;margin:0 0 16px" id="pending-{h(p['id'])}">
            <div style="display:flex;justify-content:space-between;align-items:start;gap:12px">
                <div>
                    <code style="font-size:13px;font-weight:600">{h(p['name'])}</code>
                    {' <span class="badge badge-blue">revision</span>' if p.get('diff_against') else ' <span class="badge badge-success">new</span>'}
                    {tools_badges}
                    <div style="color:#8b949e;font-size:12px;margin-top:4px">{h(p['summary'])}</div>
                    {_requires_html(p.get('requires', {}), p.get('undeclared_secrets', []))}
                </div>
            </div>
            {_skill_files_html(p, "code", "prompt", "active_code", "active_prompt")}
            <div style="display:flex;gap:8px;margin-top:12px">
                <form hx-post="/skills/approve" hx-target="#pending-{h(p['id'])}" hx-swap="outerHTML" style="display:inline">
                    <input type="hidden" name="id" value="{h(p['id'])}">
                    <button type="submit" class="btn btn-primary">Approve</button>
                </form>
                <form hx-post="/skills/reject" hx-target="#pending-{h(p['id'])}" hx-swap="outerHTML" style="display:inline;display:flex;gap:6px">
                    <input type="hidden" name="id" value="{h(p['id'])}">
                    <input type="text" name="reason" placeholder="Reason (optional)" style="font-size:12px;padding:4px 8px">
                    <button type="submit" class="btn-destroy btn-sm">Reject</button>
                </form>
            </div>
        </div>"""
    if not pending_html:
        pending_html = "<div style='color:#8b949e;font-size:13px;padding:12px 0'>No proposals awaiting review.</div>"

    active_rows = "".join(_active_skill_row_html(s) for s in list_active())

    rejected_html = ""
    for r in list_rejected()[:20]:
        reason = r.get("reason") or "(no reason given)"
        rejected_html += f"""<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:12px">
            <code>{h(r['name'])}</code> — <span style="color:#8b949e">{h(reason)}</span>
        </div>"""
    if not rejected_html:
        rejected_html = "<div style='color:#8b949e;font-size:13px'>No rejected proposals.</div>"

    return HTMLResponse(layout("Skills", f"""
    <div class="page-header">
        <h1>Skills</h1>
        <p>Everything Cortex grows for itself — a prompt (a procedure it follows), code (tools it can
        call), or both. Every proposal — new or a revision to an existing skill — needs your approval
        before it can run or enter the system prompt. Approved files are hash-pinned; the agent can't
        edit them in place, only propose a new version.</p>
    </div>
    <div class="page-content">
        <div class="page-section">
            <h2>Pending review</h2>
            {pending_html}
        </div>
        <div class="page-section">
            <h2>Active</h2>
            <div class="table-container">
                <table>
                    <thead><tr><th>Name</th><th>Ver</th><th>Kind</th><th>Secrets / config</th><th>Status</th><th>Approved</th><th></th></tr></thead>
                    <tbody>{active_rows or '<tr><td colspan="7" style="text-align:center;color:#8b949e;padding:24px">No active skills yet — ask the agent to build one.</td></tr>'}</tbody>
                </table>
            </div>
        </div>
        <div class="page-section">
            <h2>Rejected</h2>
            {rejected_html}
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))


@router.post("/skills/approve")
async def skills_approve(request: Request, user: str = Depends(require_user)):
    from cortex.skills.registry import approve_skill
    form = await request.form()
    proposal_id = form.get("id", "")
    try:
        await approve_skill(proposal_id, approver=user)
    except ValueError as e:
        return HTMLResponse(f"<div class='flash flash-error'>{h(str(e))}</div>")
    return HTMLResponse(f"<div class='flash flash-success'>Approved — live on the next agent turn.</div>")


@router.post("/skills/reject")
async def skills_reject(request: Request, user: str = Depends(require_user)):
    from cortex.skills.registry import reject_skill
    form = await request.form()
    proposal_id = form.get("id", "")
    reason = form.get("reason", "")
    try:
        await reject_skill(proposal_id, reason=reason, approver=user)
    except ValueError as e:
        return HTMLResponse(f"<div class='flash flash-error'>{h(str(e))}</div>")
    return HTMLResponse("<div class='flash'>Rejected.</div>")


@router.post("/skills/deactivate")
async def skills_deactivate(request: Request, user: str = Depends(require_user)):
    from cortex.skills.registry import deactivate_skill
    form = await request.form()
    name = form.get("name", "")
    await deactivate_skill(name)
    return HTMLResponse("")


@router.post("/skills/configure")
async def skills_configure(request: Request, user: str = Depends(require_user)):
    from cortex.skills.registry import write_config, list_active
    form = await request.form()
    name = form.get("name", "")
    key = form.get("key", "")
    value = form.get("value", "")
    try:
        write_config(name, key, value)
    except ValueError as e:
        return HTMLResponse(f"<div class='flash flash-error'>{h(str(e))}</div>")
    for s in list_active():
        if s["name"] == name:
            return HTMLResponse(_active_skill_row_html(s))
    return HTMLResponse("")


# ── Memory ────────────────────────────────────────────────────────────────────

@router.get("/memory")
async def memory_page(request: Request, user: str = Depends(require_user)):
    all_sessions = list_sessions(user)
    facts = get_facts(user)

    facts_rows = "".join(
        (lambda _fid: f"""<tr id="fact-{_fid}">
            <td style='max-width:400px;word-break:break-word;font-size:13px'>{h(f.get('fact',''))}</td>
            <td style='color:#8b949e;font-size:11px;white-space:nowrap'>{h(f.get('ts','')[:10])}</td>
            <td style='text-align:right'>
                <form hx-post="/memory/delete-fact" hx-target="#fact-{_fid}" hx-swap="delete" style='display:inline'>
                    <input type="hidden" name="id" value="{h(f.get('id',''))}">
                    <button type="submit" class="btn-destroy btn-sm">Delete</button>
                </form>
            </td>
        </tr>""")(f.get('id') or hashlib.md5(f.get('fact','').encode()).hexdigest()[:8])
        for f in facts
    ) or '<tr><td colspan="3" style="text-align:center;color:#8b949e;padding:24px">No facts yet</td></tr>'

    sessions_rows = "".join(
        f"""<tr id="session-{s['id']}">
            <td style='color:#8b949e;font-size:11px;white-space:nowrap'>{h(s.get('updated','')[:16])}</td>
            <td style='font-size:13px'>
                <a href='/chat?session={s["id"]}'>{h(s.get('title','Session')[:60])}</a>
                <span style='color:#8b949e;font-size:11px;margin-left:8px'>{s.get('message_count',0)} msgs</span>
            </td>
            <td style='text-align:right'>
                <form hx-post="/memory/delete-session" hx-target="#session-{s['id']}" hx-swap="delete"
                      hx-confirm="Delete session?" style='display:inline'>
                    <input type="hidden" name="session_id" value="{s['id']}">
                    <button type="submit" class="btn-destroy btn-sm">Delete</button>
                </form>
            </td>
        </tr>"""
        for s in all_sessions[:50]
    ) or '<tr><td colspan="3" style="text-align:center;color:#8b949e;padding:24px">No sessions yet</td></tr>'

    return HTMLResponse(layout("Memory", f"""
    <div class="page-header">
        <h1>Memory</h1>
        <p>Facts and sessions the agent has stored. For tools the agent has built for itself,
        see <a href="/skills">Skills</a>.</p>
    </div>
    <div class="page-content">
        <div class="page-section">
            <h2>Facts <span style='font-weight:400;color:#8b949e;font-size:13px'>{len(facts)} total</span></h2>
            <div class="table-container">
                <table>
                    <thead><tr><th>Fact</th><th>Learned</th><th style='width:80px'></th></tr></thead>
                    <tbody>{facts_rows}</tbody>
                </table>
            </div>
        </div>
        <div class="page-section">
            <h2>Sessions <span style='font-weight:400;color:#8b949e;font-size:13px'>{len(all_sessions)} total</span></h2>
            <div class="table-container">
                <table>
                    <thead><tr><th>Updated</th><th>Title</th><th style='width:80px'></th></tr></thead>
                    <tbody>{sessions_rows}</tbody>
                </table>
            </div>
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))


@router.post("/memory/delete-session")
async def memory_delete_session(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    delete_session(user, form.get("session_id", ""))
    return HTMLResponse("")


@router.post("/memory/delete-fact")
async def memory_delete_fact(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    delete_fact(user, form.get("id", ""))
    return HTMLResponse("")


# ── Schedule ──────────────────────────────────────────────────────────────────

@router.get("/schedule")
async def schedule_page(request: Request, user: str = Depends(require_user)):
    tasks = get_tasks()
    rows = ""
    for t in tasks:
        tid = h(t.get('id', ''))
        disabled = t.get("disabled")
        status = "Active" if not disabled else "Paused"
        status_cls = "badge badge-success" if status == "Active" else "badge badge-warning"
        action_btns = f"""<form hx-post="/schedule/toggle" hx-target="#task-{tid}" hx-swap="outerHTML" style='display:inline'>
            <input type="hidden" name="id" value="{tid}">
            <input type="hidden" name="action" value="{"resume" if disabled else "pause"}">
            <button type="submit" class="btn btn-sm">{"Resume" if disabled else "Pause"}</button>
        </form>
        <form hx-post="/schedule/run-now" hx-target="#task-{tid}" hx-swap="outerHTML" style='display:inline'>
            <input type="hidden" name="id" value="{tid}">
            <button type="submit" class="btn btn-sm" title="Run now">Run</button>
        </form>
        <form hx-delete="/schedule/{tid}" hx-target="#task-{tid}" hx-swap="delete"
              hx-confirm="Remove this scheduled task?" style='display:inline'>
            <button type="submit" class="btn-destroy btn-sm">Delete</button>
        </form>"""
        rows += f"""<tr id="task-{tid}">
            <td style="max-width:300px">{h(t.get('prompt', '')[:80])}</td>
            <td style="white-space:nowrap">{t.get('interval_minutes', 60)} min</td>
            <td><span class="{status_cls}">{status}</span></td>
            <td style="color:#8b949e;font-size:11px">{h(t.get('last_run', 'never'))[:16]}</td>
            <td style="white-space:nowrap">{action_btns}</td>
        </tr>"""

    return HTMLResponse(layout("Schedule", f"""
    <div class="page-header">
        <h1>Schedule</h1>
        <p>Tasks the agent runs automatically at set intervals.</p>
    </div>
    <div class="page-content">
        <div class="page-section">
            <div class="table-container">
                <table>
                    <thead><tr><th>Prompt</th><th>Interval</th><th>Status</th><th>Last run</th><th></th></tr></thead>
                    <tbody>{rows or '<tr><td colspan="5" style="text-align:center;color:#8b949e;padding:24px">No scheduled tasks yet. Add one below.</td></tr>'}</tbody>
                </table>
            </div>
        </div>
        <div class="page-section">
            <h2>Add task</h2>
            <div class="card-box" style="max-width:500px">
                <form hx-post="/schedule/add" hx-target="body" hx-swap="outerHTML">
                    <div class="form-control">
                        <label>Prompt</label>
                        <input type="text" name="prompt" placeholder="Check my todos" required>
                    </div>
                    <div class="form-control">
                        <label>Interval (minutes)</label>
                        <input type="number" name="interval_minutes" value="60" min="1" style="max-width:120px">
                    </div>
                    <button type="submit" class="btn btn-primary">Add task</button>
                </form>
            </div>
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))


@router.post("/schedule/add")
async def schedule_add(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    add_task({
        "prompt": form.get("prompt", ""),
        "interval_minutes": int(form.get("interval_minutes", 60)),
        "user": "default",
    })
    return RedirectResponse("/schedule", status_code=303)


@router.delete("/schedule/{task_id}")
async def schedule_delete(request: Request, task_id: str, user: str = Depends(require_user)):
    remove_task(task_id)
    return ""


@router.post("/schedule/toggle")
async def schedule_toggle(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    task_id = form.get("id", "")
    action = form.get("action", "")
    if action == "pause":
        pause_task(task_id)
    elif action == "resume":
        resume_task(task_id)
    # Return updated row
    tasks = get_tasks()
    for t in tasks:
        if t.get("id") == task_id:
            disabled = t.get("disabled")
            status = "Paused" if disabled else "Active"
            status_cls = "badge badge-warning" if disabled else "badge badge-success"
            next_action = "resume" if disabled else "pause"
            next_label = "Resume" if disabled else "Pause"
            action_btns = f"""<form hx-post="/schedule/toggle" hx-target="#task-{task_id}" hx-swap="outerHTML" style='display:inline'>
                <input type="hidden" name="id" value="{task_id}">
                <input type="hidden" name="action" value="{next_action}">
                <button type="submit" class="btn btn-sm">{next_label}</button>
            </form>
            <form hx-post="/schedule/run-now" hx-target="#task-{task_id}" hx-swap="outerHTML" style='display:inline'>
                <input type="hidden" name="id" value="{task_id}">
                <button type="submit" class="btn btn-sm">Run</button>
            </form>
            <form hx-delete="/schedule/{task_id}" hx-target="#task-{task_id}" hx-swap="delete" hx-confirm="Remove?" style='display:inline'>
                <button type="submit" class="btn-destroy btn-sm">Delete</button>
            </form>"""
            return HTMLResponse(f"""<tr id="task-{task_id}">
                <td style="max-width:300px">{h(t.get('prompt', '')[:80])}</td>
                <td style="white-space:nowrap">{t.get('interval_minutes', 60)} min</td>
                <td><span class="{status_cls}">{status}</span></td>
                <td style="color:#8b949e;font-size:11px">{h(t.get('last_run', 'never'))[:16]}</td>
                <td style="white-space:nowrap">{action_btns}</td>
            </tr>""")
    return HTMLResponse("")


@router.post("/schedule/run-now")
async def schedule_run_now(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    run_now(form.get("id", ""))
    return HTMLResponse("<span style='color:#3fb950;font-size:12px'>Queued to run</span>")


# ── Tasks (background task ledger) ─────────────────────────────────────────────

@router.get("/tasks")
async def tasks_page(request: Request, user: str = Depends(require_user)):
    from cortex.scheduler import get_ledger, get_active_tasks, get_tasks as get_sched

    ledger = get_ledger()
    active = get_active_tasks()
    scheduled = get_sched()

    # Active + recent background tasks. Ordinary chat turns are never recorded
    # here (this page is autonomous-work only) — but the ledger is an
    # append-only log, so entries from before that was true can still be on
    # disk; skip them defensively rather than leaving stale rows visible.
    task_rows = ""
    for t in [t for t in ledger if t.get("kind") != "chat"][:50]:
        status = t.get("status", "unknown")
        status_cls = {
            "queued": "badge badge-warning",
            "running": "badge badge-blue",
            "succeeded": "badge badge-success",
            "failed": "badge badge-danger",
        }.get(status, "badge badge-warning")
        kind = t.get("kind", "?")
        kind_icon = {"background": icon('arrow-repeat'), "scheduled": icon('clock'), "heartbeat": icon('heart-pulse')}.get(kind, icon('list-task'))
        prompt = h(t.get("prompt", t.get("source", ""))[:80])
        session = h(t.get("session_id", "")[:8])
        created = h(t.get("created", "")[:16])
        summary = h(t.get("summary", t.get("error", ""))[:100])
        task_rows += f"""<tr>
            <td style="font-size:14px">{kind_icon}</td>
            <td><span class="{status_cls}">{status}</span></td>
            <td style="max-width:300px">{prompt}</td>
            <td style="color:#8b949e;font-size:11px">{session}</td>
            <td style="color:#8b949e;font-size:11px">{created}</td>
            <td style="color:#8b949e;font-size:11px">{summary}</td>
        </tr>"""

    # Scheduled jobs
    sched_rows = ""
    for t in scheduled:
        status = "Paused" if t.get("disabled") else "Active"
        status_cls = "badge badge-warning" if t.get("disabled") else "badge badge-success"
        kind = t.get("kind", "every")
        sched_str = {"every": f"every {t.get('interval', t.get('interval_minutes', 60))}",
                     "at": f"at {t.get('at', '?')}",
                     "cron": f"cron {t.get('cron', '?')}"}.get(kind, kind)
        prompt = h(t.get("prompt", "")[:80])
        sched_rows += f"""<tr>
            <td><span class="{status_cls}">{status}</span></td>
            <td style="color:#8b949e;font-size:11px">{kind}</td>
            <td style="color:#8b949e;font-size:11px">{sched_str}</td>
            <td style="max-width:300px">{prompt}</td>
        </tr>"""

    active_count = len(active)
    active_badge = f"<span class='badge badge-blue'>{active_count} active</span>" if active_count else ""

    return HTMLResponse(layout("Tasks", f"""
    <div class="page-header">
        <h1>Tasks {active_badge}</h1>
        <p>Background work the agent is doing or has done autonomously. Review the results.</p>
    </div>
    <div class="page-content">
        <div class="page-section">
            <h2>Background Tasks</h2>
            <div class="table-container">
                <table>
                    <thead><tr><th></th><th>Status</th><th>Task</th><th>Session</th><th>Started</th><th>Result</th></tr></thead>
                    <tbody>{task_rows or '<tr><td colspan="6" style="text-align:center;color:#8b949e;padding:24px">No background tasks yet.</td></tr>'}</tbody>
                </table>
            </div>
        </div>
        <div class="page-section">
            <h2>Scheduled Jobs</h2>
            <div class="table-container">
                <table>
                    <thead><tr><th>Status</th><th>Kind</th><th>Schedule</th><th>Prompt</th></tr></thead>
                    <tbody>{sched_rows or '<tr><td colspan="4" style="text-align:center;color:#8b949e;padding:24px">No scheduled jobs. Ask the agent to schedule something.</td></tr>'}</tbody>
                </table>
            </div>
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))


# ── MCP Servers ────────────────────────────────────────────────────────────────

@router.get("/mcp")
async def mcp_page(request: Request, user: str = Depends(require_user)):
    from cortex.mcp.registry import discover_servers, get_server_config
    servers = discover_servers()

    rows = ""
    for name, cfg in servers.items():
        enabled = cfg.get("enabled", True)
        if not enabled:
            status = "Disabled"
            status_cls = "badge badge-warning"
            tools_cell = "—"
        else:
            # Test connection by loading tools from this server
            try:
                from cortex.agent.mcp import build_mcp_client
                client = await build_mcp_client()
                tools = await client.get_tools(server_name=name) if hasattr(client, 'get_tools') else []
                # fall back: filter by checking tool names — MultiServerMCPClient.get_tools() returns all
                tools_cell = f"<span class='badge badge-success'>Connected</span>"
                status = "Connected"
                status_cls = "badge badge-success"
            except Exception as e:
                status = "Disconnected"
                status_cls = "badge badge-danger"
                tools_cell = f"<span style='color:#8b949e;font-size:11px' title='{h(str(e)[:100])}'>error</span>"

        action = ""
        if enabled:
            action = f"""<form hx-post="/mcp/remove" hx-target="#mcp-{h(name)}" hx-swap="delete"
                  hx-confirm="Remove {h(name)}?" style='display:inline'>
                <input type="hidden" name="name" value="{h(name)}">
                <button type="submit" class="btn-destroy btn-sm">Remove</button>
            </form>"""
        else:
            action = f"""<form hx-post="/mcp/remove" hx-target="#mcp-{h(name)}" hx-swap="delete" style='display:inline'>
                <input type="hidden" name="name" value="{h(name)}">
                <button type="submit" class="btn-destroy btn-sm">Remove</button>
            </form>"""

        rows += f"""<tr id="mcp-{h(name)}">
            <td><code style="font-size:12px">{h(name)}</code></td>
            <td><span class="{status_cls}">{status}</span></td>
            <td>{tools_cell}</td>
            <td style="color:#8b949e;font-size:12px">{h(cfg.get('description', ''))}</td>
            <td style="white-space:nowrap">{action}</td>
        </tr>"""

    return HTMLResponse(layout("MCP", f"""
    <div class="page-header">
        <h1>MCP Servers</h1>
        <p>Model Context Protocol servers that provide additional tools. Tools are loaded lazily per agent run via langchain-mcp-adapters.</p>
    </div>
    <div class="page-content">
        <div id="mcp-flash" style="margin-bottom:12px"></div>
        <div class="page-section">
            <div class="table-container">
                <table>
                    <thead><tr><th>Name</th><th>Status</th><th>Tools</th><th>Description</th><th></th></tr></thead>
                    <tbody>{rows or '<tr><td colspan="5" style="text-align:center;color:#8b949e;padding:24px">No MCP servers configured. Add one below.</td></tr>'}</tbody>
                </table>
            </div>
        </div>
        <div class="page-section">
            <h2>Add server</h2>
            <p style="font-size:13px;color:#8b949e;margin:0 0 16px">Only HTTP/remote MCP servers are supported. Secrets are fetched from the vault.</p>
            <div class="card-box" style="max-width:600px">
                <form hx-post="/mcp/add" hx-target="#mcp-flash" hx-swap="innerHTML"
                      hx-on::after-request="if(event.detail.successful) this.reset()">
                    <div class="form-control">
                        <label>Name</label>
                        <input type="text" name="name" placeholder="my_server" required>
                    </div>
                    <div class="form-control">
                        <label>Server URL</label>
                        <input type="text" name="url" placeholder="https://mcp.example.com/mcp" required>
                    </div>
                    <div class="form-control">
                        <label>Secrets (comma-separated, optional)</label>
                        <input type="text" name="secrets" placeholder="API_KEY">
                    </div>
                    <button type="submit" class="btn btn-primary">Add server</button>
                </form>
            </div>
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))


@router.post("/mcp/add")
async def mcp_add(request: Request, user: str = Depends(require_user)):
    from cortex.mcp.registry import register_server
    form = await request.form()
    name = form.get("name", "").strip()
    url = form.get("url", "").strip()
    secrets_str = form.get("secrets", "")
    secrets = [s.strip() for s in secrets_str.split(",") if s.strip()]

    if not name or not url:
        return HTMLResponse("<div class='flash flash-error'>Name and URL are required</div>")

    name = name.replace(".", "_").replace("-", "_")

    config = {
        "type": "http",
        "enabled": True,
        "description": f"MCP server: {url}",
        "secrets": secrets,
        "url": url,
    }
    register_server(name, config)

    # Try to connect
    try:
        from cortex.agent.mcp import build_mcp_client
        client = await build_mcp_client()
        await client.get_tools()
        return HTMLResponse("<div class='flash flash-success'>Server connected</div>")
    except Exception as e:
        return HTMLResponse(f"<div class='flash flash-error'>Registered but connection failed: {h(str(e))}</div>")


@router.post("/mcp/retry")
async def mcp_retry(request: Request, user: str = Depends(require_user)):
    from cortex.mcp.registry import get_server_config
    form = await request.form()
    name = form.get("name", "").strip()
    cfg = get_server_config(name)
    if not cfg:
        return HTMLResponse(f"<tr id='mcp-{h(name)}'><td colspan='5'>Server not found</td></tr>")
    try:
        from cortex.agent.mcp import build_mcp_client
        client = await build_mcp_client()
        await client.get_tools()
        return HTMLResponse("<span class='badge badge-success'>Connected</span>")
    except Exception as e:
        return HTMLResponse(f"<span class='badge badge-danger' title='{h(str(e))}'>Failed</span>")


@router.post("/mcp/disable")
async def mcp_disable(request: Request, user: str = Depends(require_user)):
    from cortex.mcp.registry import register_server
    form = await request.form()
    name = form.get("name", "").strip()
    register_server(name, {"enabled": False, "url": ""})
    return HTMLResponse("<span class='badge badge-warning'>Disabled</span>")


@router.post("/mcp/remove")
async def mcp_remove(request: Request, user: str = Depends(require_user)):
    from cortex.mcp.registry import remove_server
    form = await request.form()
    name = form.get("name", "").strip()
    remove_server(name)
    return HTMLResponse("")


# ── Settings ──────────────────────────────────────────────────────────────────

@router.get("/settings")
async def settings_page(request: Request, user: str = Depends(require_user)):
    config = load_config()
    vault = await kernel_client.vault_list()

    vault_rows = "".join(
        f"""<tr id="vault-row-{h(k)}">
            <td><code style='font-size:12px'>{h(k)}</code></td>
            <td>
                <span id="vault-val-{h(k)}" class="vault-masked">••••••••</span>
                <button type="button" class="btn-reveal" hx-get="/settings/vault/{h(k)}"
                        hx-target="#vault-val-{h(k)}" hx-swap="innerHTML"
                        title="Reveal secret">
                    <span class="reveal-icon">{icon('eye')}</span>
                </button>
            </td>
            <td style='text-align:right'>
                <form hx-post="/settings/vault-delete" hx-target="#vault-row-{h(k)}" hx-swap="delete"
                      hx-confirm="Delete secret '{h(k)}'? This cannot be undone."
                      style='display:inline'>
                    <input type="hidden" name="name" value="{h(k)}">
                    <button type="submit" class="btn-destroy btn-sm">Delete</button>
                </form>
            </td>
        </tr>"""
        for k in vault
    ) or '<tr><td colspan="3" style="text-align:center;color:#8b949e;padding:24px">No secrets stored</td></tr>'

    model_name = config.get("model", {}).get("name", "deepseek-v4-flash")
    model_thinking = config.get("model", {}).get("thinking", "high")
    model_max_tokens = config.get("model", {}).get("max_tokens", 65536)
    def _fmt_tier(t: int) -> str:
        if t >= 1048576:
            return f"{t // 1048576}M ({t:,})"
        if t >= 1024:
            return f"{t // 1024}K ({t:,})"
        return str(t)

    # Context window + output token tiers for the current model.
    ctx_len = get_model_context_length(model_name)
    token_tiers = output_token_tiers(ctx_len)
    token_opts = "".join(
        f'<option value="{t}"{" selected" if t == model_max_tokens else ""}>{_fmt_tier(t)}</option>'
        for t in token_tiers
    )
    ctx_display = f"{ctx_len:,}" if ctx_len else "(unknown)"

    # Model picker options — dynamic from Ollama Cloud's live /v1/models list.
    available = list_ollama_models()
    if model_name not in available:
        available = sorted(set([model_name, *available]))
    model_opts = "".join(
        f'<option value="{h(m)}"{" selected" if m == model_name else ""}>{h(m)}</option>'
        for m in available
    )
    thinking_opts = "".join(
        f'<option value="{h(t)}"{" selected" if t == model_thinking else ""}>{h(l)}</option>'
        for t, l in [
            ("off", "Off — no reasoning (fastest)"),
            ("low", "Low"),
            ("medium", "Medium"),
            ("high", "High (default)"),
            ("max", "Max — deepest reasoning"),
        ]
    )

    return HTMLResponse(layout("Settings", f"""
    <div class="page-header">
        <h1>Settings</h1>
        <p>Model, secrets, and account settings.</p>
    </div>
    <div class="page-content">
        <div class="page-section">
            <h2>Model</h2>
            <div class="card-box" style="max-width:520px;margin:0 auto">
                <form hx-post="/settings/model" hx-target="body" hx-swap="outerHTML">
                    <div class="form-control">
                        <label>Provider</label>
                        <div class="readonly-field">{icon('cloud')} Ollama Cloud &middot; ollama.com</div>
                    </div>
                    <div class="form-control">
                        <label>Model</label>
                        <select name="model_name">{model_opts}</select>
                        <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">Live list from your Ollama Cloud account. Every listed model supports tool calling.</p>
                    </div>
                    <div class="form-control">
                        <label>Thinking / reasoning effort</label>
                        <select name="thinking">{thinking_opts}</select>
                        <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">For reasoning-capable models. Higher effort = deeper reasoning but slower and more tokens; Off disables it. Ignored for models without reasoning support.</p>
                    </div>
                    <div class="form-control">
                        <label>Context window</label>
                        <div class="readonly-field">{h(ctx_display)} tokens (total input + output)</div>
                    </div>
                    <div class="form-control">
                        <label>Max output tokens (per response)</label>
                        <select name="max_tokens">{token_opts}</select>
                        <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">Output tokens cap each response. Distinct from the context window (total input+output).</p>
                    </div>
                    <button type="submit" class="btn btn-primary">Save</button>
                </form>
            </div>
        </div>
        <div class="page-section">
            <h2>Secrets</h2>
            <p style="font-size:13px;color:#8b949e;margin:0 0 12px">Encrypted at rest. The agent sees them at runtime, never as plain text here.</p>
            <div id="vault-flash" style="margin-bottom:12px"></div>
            <div class="table-container" style="margin-bottom:16px">
                <table>
                    <thead><tr><th>Name</th><th>Value</th><th style='width:80px'></th></tr></thead>
                    <tbody>{vault_rows}</tbody>
                </table>
            </div>
            <div class="card-box" style="max-width:500px">
                <h3 style='margin:0 0 12px;font-size:14px;font-weight:600'>Add secret</h3>
                <form hx-post="/settings/vault" hx-target="#vault-flash" hx-swap="innerHTML"
                      hx-on::after-request="if(event.detail.successful) this.reset()">
                    <div class="form-control">
                        <label>Name</label>
                        <input type="text" name="name" placeholder="API_TOKEN" required>
                    </div>
                    <div class="form-control">
                        <label>Value</label>
                        <input type="password" name="value" required>
                    </div>
                    <button type="submit" class="btn btn-primary">Save secret</button>
                </form>
            </div>
        </div>
        <div class="page-section">
            <h2>Password</h2>
            <div class="card-box" style="max-width:500px">
                <form hx-post="/settings/password" hx-target="body" hx-swap="outerHTML">
                    <div class="form-control">
                        <label>Current password</label>
                        <input type="password" name="current" required>
                    </div>
                    <div class="form-control">
                        <label>New password</label>
                        <input type="password" name="new_password" required>
                    </div>
                    <button type="submit" class="btn btn-primary">Change password</button>
                </form>
            </div>
        </div>
    </div>
    """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))


@router.post("/settings/model")
async def settings_model(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    config = load_config()
    config.setdefault("model", {})
    # Provider is fixed to Ollama Cloud (user's chosen provider); model is the
    # free choice from the live /v1/models list.
    config["model"]["provider"] = "ollama-cloud"
    config["model"]["base_url"] = "https://ollama.com/v1"
    config["model"]["name"] = form.get("model_name", "deepseek-v4-flash")
    config["model"]["thinking"] = form.get("thinking", "high")
    try:
        mt = int(form.get("max_tokens", 65536))
        # Clamp to the model's context window (output cannot exceed context).
        ctx = get_model_context_length(config["model"]["name"])
        if ctx:
            mt = min(mt, ctx)
        config["model"]["max_tokens"] = mt
    except (TypeError, ValueError):
        config["model"]["max_tokens"] = 65536
    save_config(config)
    return RedirectResponse("/settings", status_code=303)


@router.post("/settings/vault")
async def settings_vault(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    name = form.get("name", "").strip()
    value = form.get("value", "")
    if not name or not value:
        return HTMLResponse(
            "<div class='flash flash-error'>Name and value are required</div>")
    if not value.strip():
        return HTMLResponse(
            "<div class='flash flash-error'>Value cannot be empty</div>")
    try:
        await kernel_client.vault_set(name, value)
        return HTMLResponse(
            f"<div class='flash flash-success'>Secret '{h(name)}' saved</div>")
    except Exception as e:
        return HTMLResponse(
            f"<div class='flash flash-error'>Failed to save secret: {h(str(e))}</div>")


@router.get("/settings/vault/{name}")
async def settings_vault_reveal(request: Request, name: str, user: str = Depends(require_user)):
    """Reveal a secret value (user must be authenticated)."""
    val = await kernel_client.vault_reveal(name)
    if val is None:
        return HTMLResponse("<span style='color:#f85149'>Not found</span>")
    # Mask most of the value, show first and last 4 chars
    if len(val) <= 8:
        masked = "•" * len(val)
    else:
        masked = val[:4] + "•" * (len(val) - 8) + val[-4:]
    return HTMLResponse(f"""<code style='font-size:12px;color:#3fb950'>{h(masked)}</code>
        <button type="button" class="btn-reveal" onclick="this.previousElementSibling.textContent='{h(val)}';this.remove()"
                title="Show full value" style='padding:0 4px;font-size:11px'>
            Show all
        </button>""")


@router.post("/settings/vault-delete")
async def settings_vault_delete(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    name = form.get("name", "")
    if name:
        await kernel_client.vault_delete(name)
    return HTMLResponse("")


@router.post("/settings/password")
async def settings_password(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    current = form.get("current", "")
    new_password = form.get("new_password", "")
    if not verify_password(current):
        return HTMLResponse(layout("Settings", """
        <div style="max-width:500px;margin:40px auto;padding:0 16px">
            <div style="background:#3d1c1c;border:1px solid #f8514960;border-radius:6px;padding:12px 16px;color:#f85149;font-size:13px">
                Current password is incorrect
            </div>
            <div style="margin-top:16px"><a href="/settings" class="btn">Back</a></div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS))
    if new_password:
        auth_init(new_password)
    return RedirectResponse("/settings", status_code=303)


# ── API ────────────────────────────────────────────────────────────────────────

@router.post("/api/chat")
async def api_chat(request: Request):
    body = await request.json()
    text = body.get("text", "")
    user = body.get("user", "api")
    mode = body.get("mode", "chat")
    agent = get_agent()
    return await agent._process_message({"user": user, "text": text, "mode": mode})


@router.get("/api/tools")
async def api_tools():
    return await discover_tools_async()


@router.post("/api/tools/{tool_name}/execute")
async def api_tool_execute(tool_name: str, request: Request):
    body = await request.json() if await request.body() else {}
    return await execute_tool(tool_name, body)


# ── Root ─────────────────────────────────────────────────────────────────────

@router.get("/")
async def root():
    return RedirectResponse("/chat", status_code=302)
