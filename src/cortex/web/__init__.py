"""FastAPI app — web UI routes. GitHub Primer dark theme."""

import hashlib
import os
import json
import asyncio
from pathlib import Path

from fastapi import APIRouter, Request, HTTPException, Depends
from fastapi.responses import HTMLResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from cortex.auth import init as auth_init, verify as verify_password, create_token, verify_token
from cortex.config import load as load_config, save as save_config
from cortex.tools import discover as discover_tools, execute as execute_tool, discover_async as discover_tools_async
from cortex.mode import get_access_mode, get_egress_mode, get_mode, set_mode
from cortex.memory import (get_facts, get_skills, list_sessions,
                          create_session, delete_session, delete_fact, delete_skill,
                          rename_session, touch_session, get_session_events,
                          clear_session_events)
from cortex.agent.messages import load_thread_messages
from cortex.vault import get_secret, set_secret, load_vault, save_vault
from cortex.scheduler import get_tasks, add_task, remove_task, pause_task, resume_task, run_now
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.components import message, empty, tool_call, relative_time, icon
from cortex.agent import list_ollama_models, get_model_context_length, output_token_tiers

router = APIRouter()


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
    current_mode = get_access_mode()
    session_id = request.query_params.get("session", request.cookies.get("session_id", ""))
    config = load_config()
    model_name = config.get("model", {}).get("name", "deepseek-v4-flash")
    thinking = (config.get("model", {}).get("thinking", "high") or "high").lower()
    # Per-message model picker (live Ollama Cloud list)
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
        active = "active" if s["id"] == session_id else ""
        sid = h(s["id"])
        title = h(s["title"])
        rel = h(relative_time(s.get("updated")))
        sidebar_items += f"""<div class="session-item {active}" id="session-{sid}" onclick="window.location='/chat?session={sid}'" style="cursor:pointer">
            <div class="session-title-edit" id="title-{sid}" onclick="event.stopPropagation(); showRenameForm('{sid}', '{title}')">
                <div class="title">{title}</div>
            </div>
            <form id="rename-form-{sid}" class="d-none" hx-post="/chat/rename" hx-target="#session-{sid}" hx-swap="outerHTML">
                <input type="hidden" name="session_id" value="{sid}">
                <input type="text" name="title" value="{title}" autofocus style="width:100%;padding:2px 4px;font-size:13px;background:var(--bg-primary);color:var(--text-primary);border:1px solid var(--border);border-radius:4px"
                    onkeydown="if(event.key==='Enter'){{this.form.requestSubmit();event.stopPropagation();}}if(event.key==='Escape'){{hideRenameForm('{sid}', '{title}');event.stopPropagation();}}" onclick="event.stopPropagation()">
            </form>
            <div class="session-item-actions">
                <span class="meta">{rel}</span>
                <form hx-post="/chat/delete-session" hx-target="#session-{sid}" hx-swap="delete" hx-confirm="Delete this session?" style="display:inline" onclick="event.stopPropagation()">
                    <input type="hidden" name="session_id" value="{sid}">
                    <button type="submit" class="btn-delete-session" title="Delete session">{icon('x')}</button>
                </form>
            </div>
        </div>"""
    if not sidebar_items:
        sidebar_items = '<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:13px">No sessions yet</div>'

    # --- Sidebar: Context (plain list, no icons per spec) + Settings foot ---
    skills = get_skills(user)
    facts = get_facts(user)
    ctx_html = f"""
        <div class="ctx-link" onclick="window.location='/memory'"><span>Memory</span></div>
        <div class="ctx-link" onclick="window.location='/memory'"><span>Skills</span><span class="count">{len(skills)}</span></div>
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
            </div>
            <div id="messages" class="chat-messages">
                <div class="messages-list">{messages_html}</div>
            </div>
            <div id="domain-banner" hx-get="/chat/pending" hx-trigger="load, every 3s" hx-swap="innerHTML"></div>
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
            sid = h(s["id"])
            title = h(new_title)
            rel = h(relative_time(s.get("updated")))
            is_active = "active" if session_id == current_session_id else ""
            return HTMLResponse(f"""<div class="session-item {is_active}" id="session-{sid}" onclick="window.location='/chat?session={sid}'" style="cursor:pointer">
                <div class="session-title-edit" id="title-{sid}" style="cursor:pointer" onclick="event.stopPropagation();showRenameForm('{sid}', '{title}')">
                    <div class="title">{title}</div>
                </div>
                <form id="rename-form-{sid}" class="d-none" hx-post="/chat/rename" hx-target="#session-{sid}" hx-swap="outerHTML">
                    <input type="hidden" name="session_id" value="{sid}">
                    <input type="text" name="title" value="{title}" autofocus style="width:100%;padding:2px 4px;font-size:13px;background:var(--bg-primary);color:var(--text-primary);border:1px solid var(--border);border-radius:4px"
                        onkeydown="if(event.key==='Enter'){{this.form.requestSubmit();}}if(event.key==='Escape'){{hideRenameForm('{sid}', '{title}');}}">
                </form>
                <div class="session-item-actions">
                    <span class="meta">{rel}</span>
                    <form hx-post="/chat/delete-session" hx-target="#session-{sid}" hx-swap="delete" hx-confirm="Delete this session?" style="display:inline">
                        <input type="hidden" name="session_id" value="{sid}">
                        <button type="submit" class="btn-delete-session" title="Delete session">{icon('x')}</button>
                    </form>
                </div>
            </div>""")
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
    # Sync mode to proxy
    try:
        httpx.get(f"http://egress-proxy:8103/set-mode", params={"sessionId": session_id, "mode": proxy_mode}, timeout=3.0)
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
            "http://egress-proxy:8103/pending",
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


@router.post("/chat/approve-domain")
async def chat_approve_domain(request: Request, user: str = Depends(require_user)):
    import httpx
    form = await request.form()
    domain = form.get("domain", "")
    session_id = request.cookies.get("session_id", "default")
    if not domain:
        return HTMLResponse("")
    try:
        httpx.post(
            "http://egress-proxy:8103/approve-domain",
            json={"sessionId": session_id, "domain": domain},
            timeout=3.0,
        )
    except Exception:
        pass
    return HTMLResponse("")


@router.post("/chat/deny-domain")
async def chat_deny_domain(request: Request, user: str = Depends(require_user)):
    import httpx
    form = await request.form()
    domain = form.get("domain", "")
    session_id = request.cookies.get("session_id", "default")
    if not domain:
        return HTMLResponse("")
    try:
        httpx.post(
            "http://egress-proxy:8103/deny-domain",
            json={"sessionId": session_id, "domain": domain},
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
    # Per-message model override (from the chat model picker). Persisted as the
    # new default so the sidebar + next message reflect the choice.
    model_override = (form.get("model") or "").strip()
    if model_override:
        try:
            cfg = load_config()
            cfg.setdefault("model", {})["name"] = model_override
            save_config(cfg)
        except Exception:
            pass

    if not text.strip():
        return ""

    # Validate session_id — if missing or invalid, create a new session
    from cortex.memory import get_session
    existing = get_session(user, session_id) if session_id else None
    if not existing:
        session_id = create_session(user, "New Chat")

    # Clear any previous live events for this session
    clear_session_events(user, session_id)

    # Generate a unique stream_id for this run so concurrent runs on the same
    # session get independent SSE streams (non-blocking chat).
    import uuid as _uuid
    stream_id = _uuid.uuid4().hex[:12]

    # Record this run in the background task ledger
    from cortex.scheduler import record_task, update_task_status
    run_record = {
        "id": stream_id,
        "kind": "chat",
        "source": "user",
        "prompt": text[:100],
        "session_id": session_id,
        "status": "queued",
    }
    record_task(run_record)

    # Start the agent run in background — it will push events to the SSE queue
    agent = get_agent()
    asyncio.create_task(agent._process_message({
        "user": user, "text": text, "mode": mode, "session_id": session_id,
        "stream_id": stream_id, "model": model_override or None,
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
        source_cls = "badge badge-success" if source == "builtin" else ("badge badge-blue" if source == "mcp" else "")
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


# ── Memory ────────────────────────────────────────────────────────────────────

@router.get("/memory")
async def memory_page(request: Request, user: str = Depends(require_user)):
    all_sessions = list_sessions(user)
    facts = get_facts(user)
    skills = get_skills(user)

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

    skills_rows = "".join(
        f"""<tr id="skill-{s.get('name','unnamed')}">
            <td><code style='font-size:12px'>{h(s.get('name','unnamed'))}</code></td>
            <td style='color:#8b949e;font-size:11px'>{h(s.get('ts','')[:10])}</td>
            <td style='text-align:right'>
                <form hx-post="/memory/delete-skill" hx-target="#skill-{s.get('name','unnamed')}" hx-swap="delete" style='display:inline'>
                    <input type="hidden" name="name" value="{s.get('name','')}">
                    <button type="submit" class="btn-destroy btn-sm">Delete</button>
                </form>
            </td>
        </tr>"""
        for s in skills
    ) or '<tr><td colspan="3" style="text-align:center;color:#8b949e;padding:24px">No skills yet</td></tr>'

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
        <p>Facts, sessions, and skills the agent has stored.</p>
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
        <div class="page-section">
            <h2>Skills <span style='font-weight:400;color:#8b949e;font-size:13px'>{len(skills)} total</span></h2>
            <div class="table-container">
                <table>
                    <thead><tr><th>Name</th><th>Created</th><th style='width:80px'></th></tr></thead>
                    <tbody>{skills_rows}</tbody>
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


@router.post("/memory/delete-skill")
async def memory_delete_skill(request: Request, user: str = Depends(require_user)):
    form = await request.form()
    delete_skill(user, form.get("name", ""))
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

    # Active + recent background tasks
    task_rows = ""
    for t in ledger[:50]:
        status = t.get("status", "unknown")
        status_cls = {
            "queued": "badge badge-warning",
            "running": "badge badge-blue",
            "succeeded": "badge badge-success",
            "failed": "badge badge-danger",
        }.get(status, "badge badge-warning")
        kind = t.get("kind", "?")
        kind_icon = {"chat": icon('chat'), "background": icon('arrow-repeat'), "scheduled": icon('clock'), "heartbeat": icon('heart-pulse')}.get(kind, icon('list-task'))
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
    vault = load_vault()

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
        set_secret(name, value)
        return HTMLResponse(
            f"<div class='flash flash-success'>Secret '{h(name)}' saved</div>")
    except Exception as e:
        return HTMLResponse(
            f"<div class='flash flash-error'>Failed to save secret: {h(str(e))}</div>")


@router.get("/settings/vault/{name}")
async def settings_vault_reveal(request: Request, name: str, user: str = Depends(require_user)):
    """Reveal a secret value (user must be authenticated)."""
    val = get_secret(name)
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
        delete_secret(name)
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
