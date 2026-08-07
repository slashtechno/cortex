"""Chat routes — main conversation page, send, SSE stream, mode toggle."""

import asyncio
import uuid
from datetime import datetime, timezone

import httpx
from fastapi import Request, Depends, File, UploadFile
from fastapi.responses import HTMLResponse, StreamingResponse

from cortex.agent import get_event_queue, list_ollama_models, get_model_capabilities
from cortex.agent.messages import load_thread_messages
from cortex.memory import (list_sessions, create_session, rename_session,
                           delete_session, get_session, get_session_events,
                           clear_session_events, touch_session,
                           set_session_model, get_session_model,
                           set_session_thinking, get_session_thinking)
from cortex.mode import get_mode, set_mode
from cortex import runstate
from cortex.config import load as load_config
from cortex.vault.requests import list_pending as list_vault_pending
from cortex.skills.registry import list_active as list_active_skills
from cortex.memory import get_facts
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.components import message, empty, tool_call, relative_time, icon, model_option, attachment_chip
from cortex.web.routes.deps import require_user, get_agent
from cortex.web import attachments
from cortex import kernel_client


def make_router():
    r = __import__('fastapi').APIRouter()

    # ── Helpers ──────────────────────────────────────────────────────────────

    def _ensure_session(user: str, session_id: str) -> tuple[str, bool]:
        """Return (session_id, created) -- creates a "New Chat" session if
        session_id is empty or stale. Shared by chat_send and chat_upload:
        a file can be attached before the first message is typed, so upload
        needs the same lazy-create chat_send already did, and both need to
        know whether they're the one that just created it (see the
        sidebar_oob callers below)."""
        existing = get_session(user, session_id) if session_id else None
        if existing:
            return session_id, False
        return create_session(user, "New Chat"), True

    def _sidebar_oob(user: str, session_id: str) -> str:
        """OOB fragment that adds/refreshes the sidebar's session list --
        used whenever a response might be the first one a new session's
        sidebar row needs to appear live for (see _stream_div_html's
        session_renamed branch for the other caller of this same shape)."""
        sidebar_items, _, _ = _sidebar_bits(user, session_id)
        return f'<div id="sidebar-sessions" hx-swap-oob="innerHTML">{sidebar_items}</div>'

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

    def _real_browser_toggle_html(session_id: str) -> str:
        """Real-browser toggle -- off by default, explicit opt-in per
        session (see cortex.real_browser's docstring for why this is never
        auto-detected). Mirrors _mode_pill_html's pattern."""
        from cortex import real_browser
        is_on = real_browser.is_real(session_id)
        hint = ("Real browser — driving your actual logged-in Chromium-based browser via CDP. "
                "No domain allowlist, no scoped profile: the risk-gate classifier and "
                "you watching are the only safeguards. Turn off when done."
                if is_on else
                "Isolated browser (default) — the sandboxed, contained Chromium. To use your "
                "real browser instead: some Chromium-based browsers have a runtime toggle at "
                "<browser>://inspect/#remote-debugging — check \"Allow remote debugging for "
                "this browser instance\" (got CDP reachable on port 9222 immediately in "
                "testing, no relaunch needed), then flip this on. Otherwise, quit the browser "
                "fully and relaunch with --remote-debugging-port=9222 as a launch argument. "
                "Verify the debug port is live any time at chrome://inspect/#devices (add "
                "localhost:9222 under \"Discover network targets\").")
        return f"""<div id="real-browser-toggle" class="mode-pill">
            <form hx-post="/chat/real-browser" hx-target="#real-browser-toggle" hx-swap="outerHTML" style="display:contents">
                <input type="hidden" name="real" value="{'0' if is_on else '1'}">
                <button type="button" class="{'active' if is_on else ''}" onclick="this.closest('form').requestSubmit()">
                    {icon('robot')}<span class="lbl"> Real browser: {'On' if is_on else 'Off'}</span>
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

    def _sidebar_bits(user: str, session_id: str) -> tuple[str, str, str]:
        """(sidebar_items, ctx_html, sidebar_foot) — identical computation for
        chat_page and chat_new, so it's shared instead of copy-pasted."""
        sessions = list_sessions(user)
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
        return sidebar_items, ctx_html, sidebar_foot

    def _stream_div_html(stream_id: str) -> str:
        """SSE-connect fragment for an active run. Used both when a message is
        first sent (chat_send) and when reconnecting to a run already in
        progress (chat_reconnect, called by app.js off the /chat/status poll)
        -- one definition means the two paths can't drift apart.

        The tool_start/tool_end sub-divs are NOT nested inside anything that
        gets replaced on "done" -- they used to be children of a wrapper with
        sse-swap="done" hx-swap="outerHTML", so every tool card a run
        rendered (loading cards, done cards, and anything OOB-swapped into
        them like artifact_card()) was silently deleted the instant the run
        finished, live, with no reload. "done" now only OOB-replaces
        #run-status-<stream_id> (the thinking indicator + streamed text),
        leaving already-rendered tool cards permanently in place -- the
        sse-swap="done" div itself just triggers htmx to process that OOB
        payload; hx-swap="none" means it has no swap target of its own.

        session_renamed follows the same "trigger div with hx-swap='none',
        real update travels as an OOB payload" pattern -- see chat_stream's
        session_renamed branch for what it actually swaps.
        """
        sid = h(stream_id)
        return f"""<div hx-ext="sse"
            sse-connect="/chat/stream?stream_id={sid}"
            sse-close="done">
            <div sse-swap="tool_start" hx-swap="beforeend"></div>
            <div sse-swap="tool_end" hx-swap="beforeend"></div>
            <div sse-swap="done" hx-swap="none"></div>
            <div sse-swap="session_renamed" hx-swap="none"></div>
            <div id="run-status-{sid}">
                <div class="thinking-indicator">{icon('arrow-repeat')} Cortex is working…</div>
                <div sse-swap="response_chunk" hx-swap="beforeend"></div>
            </div>
        </div>"""

    def _chat_shell_html(user: str, session_id: str, title: str, brand_line: str,
                          current_mode: str, current_thinking: str, model_opts: str,
                          messages_html: str) -> str:
        """The chat page's inner markup — sidebar + header + messages + input.

        Used by both chat_page (full page, session_id set or not) and chat_new
        (fragment, session_id always ""). Previously these were two ~90-line
        hand-copied blocks that had drifted -- chat_new was missing the stop
        button entirely, since app.js looked it up by id and that id never
        existed on that render path. One function means that can't happen
        again. Run state (stop button, SSE reconnect) and the three approval
        banners are all driven by the single #chat-status poll div below, not
        by anything specific to how this page was reached (reload vs.
        hx-boost nav), which is what makes the two converge.
        """
        sidebar_items, ctx_html, sidebar_foot = _sidebar_bits(user, session_id)
        status_label = "Active" if session_id else "New"
        return f"""
        <div class="chat-layout">
            <div class="drawer-backdrop" onclick="toggleSidebar()"></div>
            <aside class="sidebar">
                <div class="sidebar-brand">
                    <div class="app-name">{icon('cpu-fill')} Cortex</div>
                    <div class="model-name">{brand_line}</div>
                </div>
                <div class="sidebar-section-label">Sessions
                    <button class="btn-icon" title="New session" hx-post="/chat/new"
                            hx-target="main" hx-swap="innerHTML">{icon('plus-lg')}</button>
                </div>
                <div class="sidebar-body" id="sidebar-sessions">{sidebar_items}</div>
                <div class="sidebar-section-label">Context</div>
                <div class="sidebar-body" style="padding-top:0">{ctx_html}</div>
                {sidebar_foot}
            </aside>
            <div class="chat-main">
                <div class="chat-header">
                    <button class="drawer-toggle" onclick="toggleSidebar()" aria-label="Sessions">{icon('list')}</button>
                    <div class="sess-head">
                        <div class="sess-name">{h(title)}</div>
                        <div class="sess-status"><span class="status-dot"></span><span class="status-label">{status_label}</span></div>
                    </div>
                    <div class="mode-wrap">{_mode_pill_html(current_mode)}{_thinking_picker_html(current_thinking)}{_real_browser_toggle_html(session_id)}</div>
                    <button class="btn-icon btn-stop-header" id="header-stop-btn" style="display:none"
                            onclick="stopAgent()" title="Stop agent" aria-label="Stop agent">
                        {icon('stop-fill')}
                    </button>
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
                    <img id="browser-frame" alt="Live browser view">
                </div>
                <div id="chat-status" hx-get="/chat/status" hx-trigger="load, every 3s" hx-swap="none"></div>
                <div id="run-state" data-running="false" data-stream-id=""></div>
                <div id="domain-banner"></div>
                <div id="vault-banner"></div>
                <div id="approval-banner"></div>
                <div class="chat-input">
                    <div id="agent-status-bar" class="status-bar" style="display:none">
                        <span class="status-steering-hint">Queued input waiting — agent finishing current task</span>
                        <button type="button" class="btn btn-stop" onclick="stopAgent()"
                                title="Stop the running agent">Stop</button>
                    </div>
                    <div id="pending-attachments" class="pending-attachments"></div>
                    <form id="upload-form" hx-post="/chat/upload" hx-target="#pending-attachments" hx-swap="beforeend"
                          hx-encoding="multipart/form-data" hx-trigger="change from:#file-input"
                          hx-on::after-request="this.reset()" style="display:contents">
                        <input type="file" id="file-input" name="file" style="display:none">
                    </form>
                    <form class="input-row" hx-post="/chat/send" hx-target=".messages-list"
                          hx-swap="beforeend"
                          hx-on::after-request="this.elements['text'].value=''; document.getElementById('pending-attachments').innerHTML=''">
                        <select name="model" class="model-select" title="Model for this message"
                                onchange="updateAttachHint(this)">
                            {model_opts}
                        </select>
                        <button type="button" class="btn-icon btn-attach" title="Attach a file"
                                onclick="document.getElementById('file-input').click()">{icon('paperclip')}</button>
                        <input type="text" name="text" placeholder="Message Cortex…" autofocus>
                        <button type="submit" class="btn-send">{icon('send')} <span class="lbl">Send</span></button>
                    </form>
                </div>
            </div>
        </div>
        """

    def _domain_banner_html(session_id: str) -> str:
        """Pending kernel domain-approval banner as an OOB-swap div. Always
        returns a full replacement (even when empty) so a resolved approval
        actually clears the banner on the next poll instead of leaving stale
        content -- an OOB swap only touches ids present in the response."""
        inner = ""
        try:
            resp = httpx.get("http://kernel:8103/pending",
                             params={"session": session_id}, timeout=3.0)
            if resp.status_code == 200:
                pending = resp.json().get("pending", [])
                if pending:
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
                    inner = (f'<span class="banner-icon">{icon("globe")}</span>'
                             f'<span class="banner-text">Agent needs access to:</span> {items}')
        except Exception:
            pass
        cls = ' class="domain-banner"' if inner else ""
        return f'<div id="domain-banner"{cls} hx-swap-oob="outerHTML">{inner}</div>'

    async def _vault_banner_html() -> str:
        """Pending vault secret-request banner as an OOB-swap div."""
        pending = await list_vault_pending()
        inner = ""
        if pending:
            items = "".join(
                f"""<span class="pending-domain">
                    <b>{h(p['name'])}</b>{f" — {h(p['reason'])}" if p.get('reason') else ""}
                    <a href="/settings#vault" class="btn-approve" style="text-decoration:none">Add in Settings</a>
                    <form hx-post="/chat/dismiss-vault-request" hx-target="#vault-banner"
                         hx-swap="innerHTML" style="display:inline">
                        <input type="hidden" name="id" value="{h(p['id'])}">
                        <button type="submit" class="btn-deny">Dismiss</button>
                    </form>
                </span>"""
                for p in pending
            )
            inner = (f'<span class="banner-icon">{icon("key")}</span>'
                     f'<span class="banner-text">Cortex needs a secret to build a skill:</span> {items}')
        cls = ' class="domain-banner"' if inner else ""
        return f'<div id="vault-banner"{cls} hx-swap-oob="outerHTML">{inner}</div>'

    def _approval_banner_html(session_id: str) -> str:
        """Pending/approved capability banner as an OOB-swap div.

        Each pending request shows the actual tool call (see
        cortex.tools.spec.format_call) in a monospace block, not just the
        capability name, so the user can see what they're approving. Most
        pending items offer "Allow once" (this call only) alongside "Allow
        all" (the rest of the session) -- see cortex.approvals' two grant
        shapes. Approved capabilities stay listed with a Revoke button so
        a session-long grant is easy to undo without starting a new session.

        Pending items whose capability is prefixed "risk:" (see
        cortex.tools.spec.risk_check) are a different kind of request --
        the classifier flagged one specific call as risky, and there is no
        session-long grant for these by design (every flagged call gets a
        fresh look, on purpose -- see risk_check's docstring). Those get
        "Allow once" and "Deny" only, no "Allow all this session" button,
        and their prefix is stripped for display.
        """
        from cortex import approvals
        pending = approvals.list_pending(session_id)
        approved = approvals.list_approved(session_id)
        inner = ""
        if pending or approved:
            pending_items = "".join(
                f"""<div class="pending-call">
                    <div class="pending-call-head">
                        <b>{h(p['capability'].removeprefix('risk:'))}</b>
                        <span class="pending-call-time">{"flagged as risky — wants to run" if p['capability'].startswith('risk:') else "wants to run"}</span>
                    </div>
                    {f'<pre class="pending-call-detail"><code>{h(p["detail"])}</code></pre>' if p.get('detail') else ""}
                    {f'<div class="pending-call-note">{h(p["note"])}</div>' if p.get('note') else ""}
                    <div class="pending-call-actions">
                        <form hx-post="/chat/approve-once-capability" hx-target="#approval-banner"
                             hx-swap="innerHTML" style="display:inline">
                            <input type="hidden" name="id" value="{h(p['id'])}">
                            <input type="hidden" name="capability" value="{h(p['capability'])}">
                            <button type="submit" class="btn-approve" title="Approve just this one call">Allow once</button>
                        </form>
                        {"" if p['capability'].startswith('risk:') else f'''<form hx-post="/chat/approve-capability" hx-target="#approval-banner"
                             hx-swap="innerHTML" style="display:inline">
                            <input type="hidden" name="capability" value="{h(p['capability'])}">
                            <button type="submit" class="btn-approve" title="Approve every future call this session">Allow all this session</button>
                        </form>'''}
                        <form hx-post="/chat/deny-capability" hx-target="#approval-banner"
                             hx-swap="innerHTML" style="display:inline">
                            <input type="hidden" name="id" value="{h(p['id'])}">
                            <input type="hidden" name="capability" value="{h(p['capability'])}">
                            <button type="submit" class="btn-deny">Deny</button>
                        </form>
                    </div>
                </div>"""
                for p in pending
            )
            approved_items = "".join(
                f"""<span class="pending-domain">
                    <b>{h(c)}</b> — approved for this session
                    <form hx-post="/chat/revoke-capability" hx-target="#approval-banner"
                         hx-swap="innerHTML" style="display:inline">
                        <input type="hidden" name="capability" value="{h(c)}">
                        <button type="submit" class="btn-deny">Revoke</button>
                    </form>
                </span>"""
                for c in approved
            )
            text = "Agent wants to use:" if pending else "Approved for this session:"
            inner = (f'<span class="banner-icon">{icon("shield-check")}</span>'
                     f'<span class="banner-text">{text}</span> {pending_items}{approved_items}')
        cls = ' class="domain-banner"' if inner else ""
        return f'<div id="approval-banner"{cls} hx-swap-oob="outerHTML">{inner}</div>'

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
            for ev in get_session_events(user, session_id):
                if ev.get("role") == "error":
                    messages_html += message(ev.get("content", ""), role="error")
        if not messages_html:
            messages_html = empty("Send a message to start", "chat-dots")

        brand_line = f'{h(model_name)} <span class="think-badge">{icon("brain")} {h(thinking)}</span>'
        body = _chat_shell_html(user, session_id, current_title, brand_line,
                                current_mode, current_thinking, model_opts, messages_html)
        resp = HTMLResponse(layout("Chat", body, mode_active=_MODE_ACTIVE_CSS,
                                   mode_hover=_MODE_HOVER_CSS, user=user))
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
        available = list_ollama_models()
        if default_model not in available:
            available = sorted(set([default_model, *available]))
        model_opts = "".join(model_option(m, m == default_model) for m in available)

        # Returns just the <main> inner fragment (targeted by the New-session
        # button's hx-target="main" hx-swap="innerHTML"), NOT a full layout()
        # document. Swapping a whole <!doctype> document into <body> only
        # worked via browser error-recovery; a fragment is what htmx expects.
        body = _chat_shell_html(user, "", "New Chat", "New Chat", current_mode, thinking,
                                model_opts, empty("Send a message to start", "chat-dots"))
        resp = HTMLResponse(body)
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

    def _resume_if_blocked_html(session_id: str, capability: str) -> str:
        """If the agent was blocked waiting for this capability, re-send the
        last user message so it retries the gated tool call. Returns a
        hidden auto-submitting form (loaded via hx-trigger="load") if a
        resume is needed, or "" otherwise.

        Detects "was blocked" by checking if the most recent tool message
        contains the "Waiting for the user to approve" sentinel that
        gate_check() returns (the LLM paraphrases it in its own response,
        so this checks the tool result, not the assistant text).
        """
        if not (session_id and capability):
            return ""
        try:
            from cortex.agent.checkpointer import JsonCheckpointer
            cp = JsonCheckpointer()
            config = {"configurable": {"thread_id": session_id, "checkpoint_ns": ""}}
            tup = cp.get_tuple(config)
            if tup is None:
                return ""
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
                return f"""<form hx-post="/chat/send" hx-target=".messages-list"
                      hx-swap="beforeend" hx-trigger="load" style="display:none">
                    <input type="hidden" name="text" value="{safe_text}">
                </form>"""
        except Exception:
            pass
        return ""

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
        session_id = request.cookies.get("session_id", "default")
        if req_id:
            approvals.deny(session_id, req_id)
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

        # Pending attachments were uploaded (and possibly created this very
        # session, with its id already round-tripped via cookie) before this
        # send -- see chat_upload. An attachment-only send with no caption
        # is a normal thing to want ("look at this"), so only reject truly
        # empty sends.
        pending = attachments.list_pending(session_id) if session_id else []
        if not text.strip() and not pending:
            return ""

        session_id, created = _ensure_session(user, session_id)
        mode = get_mode(session_id)

        # Per-session model override
        model_override = (form.get("model") or "").strip()
        if model_override:
            set_session_model(user, session_id, model_override)

        # Same model-resolution order _build_model uses (override -> pinned
        # session model -> config default -> hardcoded fallback) -- needed
        # here too so an image attachment gets embedded only if the model
        # that's actually about to see it supports vision.
        effective_model = model_override or get_session_model(user, session_id)
        if not effective_model:
            effective_model = (load_config() or {}).get("model", {}).get("name") or "deepseek-v4-flash"
        vision = get_model_capabilities(effective_model).get("vision", False)

        clear_session_events(user, session_id)
        stream_id = uuid.uuid4().hex[:12]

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
        # agent anti-pattern where both parties block each other. Checked via
        # runstate (durable, keyed correctly by session_id) rather than the
        # old has_running_agent, which matched on stream_id by mistake and so
        # almost never actually caught a concurrent run.
        content = await attachments.build_message_content(text, pending, vision)
        if pending:
            attachments.pop_pending(session_id)
        attach_html = "".join(f'<div class="msg-attach-name">{h(a["filename"])}</div>' for a in pending)
        # For an attachment-only send (no caption), _generate_title needs
        # something other than an empty string to summarize -- the filenames
        # are the only signal available. Only affects title generation, not
        # what's shown in the sent message bubble (attach_html already
        # covers that from the original `text`).
        title_seed = text.strip() or (", ".join(a["filename"] for a in pending) if pending else text)
        # Reload must show the same thing the live send did (typed caption +
        # filename tags), not the raw content blocks the model sees (full
        # inlined file text, base64 image data) -- see load_thread_messages'
        # HumanMessage branch, which reads this back out of the stored
        # message's additional_kwargs instead of re-deriving it from content.
        human_kwargs = {"caption": text, "attachments": [a["filename"] for a in pending]} if pending else {}

        from cortex.steering import steer
        is_running = runstate.get_running_stream(user, session_id) is not None
        if is_running:
            steer(session_id, content)
            # Show the user's message so they see it was queued for steering
            user_msg_html = message(h(text) + attach_html, role="user",
                                    ts=datetime.now(timezone.utc).isoformat())
            waiting_html = f'<div class="thinking-indicator">{icon("arrow-repeat")} Queued — agent will respond shortly…</div>'
            return HTMLResponse(user_msg_html + waiting_html)

        clear_session_events(user, session_id)

        # Start agent in background
        agent = get_agent()
        asyncio.create_task(agent._process_message({
            "user": user, "text": title_seed, "content": content, "human_kwargs": human_kwargs,
            "mode": mode, "session_id": session_id, "stream_id": stream_id,
        }))

        # Return user message + SSE div immediately
        user_msg_html = message(h(text) + attach_html, role="user",
                                ts=datetime.now(timezone.utc).isoformat())
        # A brand-new session doesn't exist in the sidebar's already-rendered
        # HTML -- without this OOB swap it stays invisible (not even a "New
        # Chat" row) until the next full page load, same class of bug as
        # session_renamed below.
        sidebar_oob = _sidebar_oob(user, session_id) if created else ""
        resp = HTMLResponse(user_msg_html + _stream_div_html(stream_id) + sidebar_oob)
        resp.set_cookie(key="session_id", value=session_id)
        return resp

    @r.post("/chat/upload")
    async def chat_upload(request: Request, file: UploadFile = File(...),
                          user: str = Depends(require_user)):
        """Attach a file to the message about to be sent. Runs in every mode
        tier the same way -- see attachments.py's docstring for why this
        isn't gated behind workspace_write's dangerous-tier check."""
        session_id = request.cookies.get("session_id", "")
        session_id, created = _ensure_session(user, session_id)

        data = await file.read()
        kind = attachments.classify(file.filename or "upload")

        if kind == "image":
            effective_model = get_session_model(user, session_id)
            if not effective_model:
                effective_model = (load_config() or {}).get("model", {}).get("name") or "deepseek-v4-flash"
            vision = get_model_capabilities(effective_model).get("vision", False)
            if not vision:
                # Server-side defense in depth -- the composer JS disables
                # image attach for non-vision models, but paste/drop can
                # bypass a client-side-only check.
                resp = HTMLResponse(
                    f'<div class="attach-error">{icon("exclamation-triangle")} '
                    f'"{h(file.filename)}" can\'t be attached — the current model '
                    f'doesn\'t support images. Switch to a vision model first.</div>'
                )
                if created:
                    resp.set_cookie(key="session_id", value=session_id)
                return resp

        meta = attachments.save_upload(session_id, file.filename or "upload", data)
        chip = attachment_chip(meta["id"], meta["filename"], meta["kind"])
        sidebar_oob = _sidebar_oob(user, session_id) if created else ""
        resp = HTMLResponse(chip + sidebar_oob)
        if created:
            resp.set_cookie(key="session_id", value=session_id)
        return resp

    @r.post("/chat/upload/remove")
    async def chat_upload_remove(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        session_id = request.cookies.get("session_id", "")
        attachment_id = form.get("id", "")
        if session_id and attachment_id:
            attachments.remove_pending(session_id, attachment_id)
        return HTMLResponse("")

    @r.get("/chat/stream")
    async def chat_stream(stream_id: str, user: str = Depends(require_user)):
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
                    # payload carries its own role -- "assistant" or "error"
                    # -- so a stopped/failed run renders the same red ERROR
                    # label live as it does after a reload (chat_page reads
                    # the same role from the persisted error event). Before
                    # this, every live "done" was hardcoded to role=assistant
                    # regardless of outcome, so a live error looked identical
                    # to a normal reply while a reload showed it correctly --
                    # exactly the kind of SSE-vs-normal-request inconsistency
                    # this refactor is about eliminating.
                    html = message(payload["text"], role=payload.get("role", "assistant"),
                                  ts=datetime.now(timezone.utc).isoformat())
                    # OOB-replace only #run-status-<stream_id> (thinking
                    # indicator + streamed text), not the whole SSE wrapper --
                    # see _stream_div_html's docstring for why that used to
                    # delete every tool card the run had rendered.
                    oob = f'<div id="run-status-{h(stream_id)}" hx-swap-oob="outerHTML">{html}</div>'
                    yield f"event: done\ndata: {oob.replace(chr(10), '')}\n\n"
                    break
                elif event_type == "tool_start":
                    yield f"event: tool_start\ndata: {payload.replace(chr(10), '')}\n\n"
                elif event_type == "tool_end":
                    yield f"event: tool_end\ndata: {payload.replace(chr(10), '')}\n\n"
                elif event_type == "session_renamed":
                    # payload: {"session_id": ..., "title": ...}. Rebuilds the
                    # sidebar row through the same _sidebar_bits/_session_item_html
                    # used everywhere else, so a live rename can't render
                    # differently than a reload does.
                    renamed_id = payload["session_id"]
                    title = payload["title"]
                    sidebar_items, _, _ = _sidebar_bits(user, renamed_id)
                    oob = (f'<div class="sess-name" hx-swap-oob="innerHTML:.sess-name">{h(title)}</div>'
                           f'<div id="sidebar-sessions" hx-swap-oob="innerHTML">{sidebar_items}</div>')
                    yield f"event: session_renamed\ndata: {oob.replace(chr(10), '')}\n\n"
                elif event_type == "response_chunk":
                    yield f"event: response_chunk\ndata: {payload}\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream")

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
        """Force-stop the running agent for this session.

        Sets the stop signal runstate.start_run() handed out when the run
        began; the run loop races its work against that signal, so this
        interrupts immediately -- mid-model-call or mid-tool -- not just at
        the next tool boundary.
        """
        session_id = request.cookies.get("session_id", "")
        if not session_id:
            return HTMLResponse("")
        runstate.request_stop(session_id)
        return HTMLResponse("")

    return r


router = make_router()
