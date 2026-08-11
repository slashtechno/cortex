"""Chat page HTML partials — pure functions, no route decorators.

Split out of the old flat chat.py (Phase 2 of the maintainability refactor,
see claude-plans/vectorized-purring-turtle.md): none of these close over
anything from a router-factory scope, so this is a mechanical extraction.
Imported by chat/page.py, chat/send.py, and chat/approvals.py.
"""

import httpx

from cortex.memory import list_sessions, create_session, get_session
from cortex.vault.requests import list_pending as list_vault_pending
from cortex.web.templates import h
from cortex.web.components import icon, relative_time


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
    sidebar_items = _sidebar_bits(user, session_id)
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
    # tier-N classes let CSS color each tier's active state distinctly
    # (gray/blue/red, matching what the tier actually means) instead of one
    # uniform accent color for "active" regardless of which tier it is.
    basic_on = "active tier-basic" if current_mode == "basic" else ""
    ask_on = "active tier-ask" if current_mode == "ask" else ""
    dangerous_on = "active tier-dangerous" if current_mode == "dangerous" else ""
    hints = {
        "basic": "Basic — web search, fetch, calculator only",
        "ask": "Ask — workspace + browser, proxy enforced, approval required",
        "dangerous": "Dangerous — direct internet, unrestricted tools",
    }
    # Per-button title tooltips replace the old always-visible hint line
    # below the pill -- a label that has to explain the control on every
    # render is a sign the control itself isn't communicating enough
    # (Apple HIG: "if you need a label to explain a control, the mapping
    # is weak"). id lives on the outer wrapper, not the flex-row
    # .mode-pill div, so hx-target="#mode-pill" replaces this whole thing
    # cleanly on every mode change.
    return f"""<div id="mode-pill">
        <div class="mode-pill">
            <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
                <input type="hidden" name="mode" value="basic">
                <button type="button" class="{basic_on}" title="{hints['basic']}" onclick="this.closest('form').requestSubmit()">
                    {icon('lock')}<span class="lbl"> Basic</span>
                </button>
            </form>
            <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
                <input type="hidden" name="mode" value="ask">
                <button type="button" class="{ask_on}" title="{hints['ask']}" onclick="this.closest('form').requestSubmit()">
                    {icon('globe')}<span class="lbl"> Ask</span>
                </button>
            </form>
            <form hx-post="/chat/mode" hx-target="#mode-pill" hx-swap="outerHTML" style="display:contents">
                <input type="hidden" name="mode" value="dangerous">
                <button type="button" class="{dangerous_on}" title="{hints['dangerous']}" onclick="this.closest('form').requestSubmit()">
                    {icon('robot')}<span class="lbl"> Dangerous</span>
                </button>
            </form>
        </div>
    </div>"""


def _real_browser_toggle_html(session_id: str) -> str:
    """Real-browser toggle -- off by default, explicit opt-in per
    session (see cortex.real_browser's docstring for why this is never
    auto-detected). Mirrors _mode_pill_html's pattern. Full explanation
    lives in the real-browser-modal partial (web/templates/__init__.py),
    not inline here -- this pill just opens it."""
    from cortex import real_browser
    is_on = real_browser.is_real(session_id)
    return f"""<div id="real-browser-toggle" class="mode-pill">
        <form hx-post="/chat/real-browser" hx-target="#real-browser-toggle" hx-swap="outerHTML" style="display:contents">
            <input type="hidden" name="real" value="{'0' if is_on else '1'}">
            <button type="button" class="{'active' if is_on else ''}" onclick="this.closest('form').requestSubmit()">
                {icon('robot')}<span class="lbl"> Real browser: {'On' if is_on else 'Off'}</span>
            </button>
        </form>
        <button type="button" class="btn-icon" title="What is this?" onclick="openModal('real-browser-modal')">{icon('info-circle')}</button>
    </div>"""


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


def _sidebar_bits(user: str, session_id: str) -> str:
    """sidebar_items — identical computation for chat_page and chat_new,
    so it's shared instead of copy-pasted."""
    sessions = list_sessions(user)
    return "".join(
        _session_item_html(s["id"], s["title"], relative_time(s.get("updated")),
                           s["id"] == session_id)
        for s in sessions
    ) or '<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:13px">No sessions yet</div>'


def _rail_sessions_html(user: str, session_id: str) -> str:
    """The chat page's `sidebar_extra` for layout()'s single nav column.

    Just Sessions -- no "Context" (Memory/Skills/Facts) shortcut section
    anymore. Those already have full nav entries right above this, and
    sessions are the thing actually worth scrolling through here; a
    shortcut section competing for the same flex space was squeezing the
    session list down to 2 visible rows.
    """
    sidebar_items = _sidebar_bits(user, session_id)
    return f"""<div class="sidebar-section-label">Sessions
        <button class="btn-icon" title="New session" hx-post="/chat/new"
                hx-target="main" hx-swap="innerHTML"
                hx-push-url="/chat">{icon('plus-lg')}</button>
    </div>
    <div class="sidebar-body" id="sidebar-sessions">{sidebar_items}</div>"""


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
            <div class="stream-text" sse-swap="response_chunk" hx-swap="beforeend"></div>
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

    Chat page markup lives in exactly one place, here — don't hand-copy
    chat-header/input markup into a new route (see AGENTS.md's Gotchas).
    """
    status_label = "active" if session_id else "new"
    return f"""
    <div class="chat-layout">
        <div class="drawer-backdrop" onclick="toggleSidebar()"></div>
        <div class="chat-main">
            <div class="chat-header">
                <button class="drawer-toggle" onclick="toggleSidebar()" aria-label="Sessions">{icon('list')}</button>
                <div class="sess-head">
                    <span class="crumb-prefix">Chat /</span>
                    <span class="sess-name">{h(title)}</span>
                </div>
                <div class="sess-status"><span class="status-dot"></span><span class="status-label">{status_label}</span><span class="sess-model">· {brand_line}</span></div>
                <div class="mode-wrap">{_mode_pill_html(current_mode)}</div>
                <div class="header-more-wrap">
                    <button class="btn-icon" onclick="toggleHeaderMore()" title="Thinking effort, real browser">{icon('sliders')}</button>
                    <div class="header-more-panel" id="header-more-panel">
                        {_thinking_picker_html(current_thinking)}
                        {_real_browser_toggle_html(session_id)}
                    </div>
                </div>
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
                    <select name="model" class="model-select"
                            title="Model for this session. Picking one here pins it to this session only — other sessions keep their own pinned model, or the global default (Settings → Model) if never changed here."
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
    """Pending + approved kernel domain-approval banner as an OOB-swap div.

    Mirrors _approval_banner_html's shape for capabilities: pending
    requests get Approve/Deny, and domains already approved this session
    stay listed with a Revoke button so a session-long domain grant is
    visible and reversible the same way a capability grant is -- domains
    used to only ever show up while pending, then vanish from the UI
    forever the instant they were approved.

    Always returns a full replacement (even when empty) so a resolved
    approval actually clears the banner on the next poll instead of
    leaving stale content -- an OOB swap only touches ids present in the
    response."""
    inner = ""
    try:
        resp = httpx.get("http://kernel:8103/allowed",
                         params={"session": session_id}, timeout=3.0)
        pending, extra = [], []
        if resp.status_code == 200:
            data = resp.json()
            pending = data.get("pending", [])
            extra = data.get("extra", [])
        if pending or extra:
            pending_items = "".join(
                f"""<span class="pending-domain">
                    {h(d)}
                    <form hx-post="/chat/approve-domain" hx-target="#domain-banner"
                         hx-swap="innerHTML" style="display:inline">
                        <input type="hidden" name="domain" value="{h(d)}">
                        <button type="submit" class="btn-approve">Approve</button>
                    </form>
                    <form hx-post="/chat/deny-domain" hx-target="#domain-banner"
                         hx-swap="innerHTML" style="display:inline">
                        <input type="hidden" name="domain" value="{h(d)}">
                        <button type="submit" class="btn-deny">Deny</button>
                    </form>
                </span>"""
                for d in pending
            )
            approved_items = "".join(
                f"""<span class="pending-domain">
                    <b>{h(d)}</b> — approved for this session
                    <form hx-post="/chat/revoke-domain" hx-target="#domain-banner"
                         hx-swap="innerHTML" style="display:inline">
                        <input type="hidden" name="domain" value="{h(d)}">
                        <button type="submit" class="btn-deny">Revoke</button>
                    </form>
                </span>"""
                for d in extra
            )
            text = "Agent needs access to:" if pending else "Approved for this session:"
            inner = (f'<span class="banner-icon">{icon("globe")}</span>'
                     f'<span class="banner-text">{text}</span> {pending_items}{approved_items}')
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


def _has_pending_approvals(session_id: str) -> bool:
    """True if this session still has any unresolved capability or domain
    approval request. One agent turn can flag several tool calls at once
    (each _gated wrapper requests independently, see cortex.approvals'
    docstring), which renders as several banner cards -- resuming after
    the *first* one resolves fires the agent again while a sibling call is
    still blocked, producing a redundant second "Continue" round-trip once
    that one is finally handled too. Gating the resume on this instead of
    "was anything blocked" makes it wait for the whole turn to clear."""
    if not session_id:
        return False
    from cortex import approvals
    if approvals.list_pending(session_id):
        return True
    try:
        resp = httpx.get("http://kernel:8103/pending",
                         params={"session": session_id}, timeout=3.0)
        if resp.status_code == 200 and resp.json().get("pending"):
            return True
    except Exception:
        pass
    return False


def _resume_if_blocked_html(session_id: str, capability: str) -> str:
    """If the agent was blocked waiting for this capability -- and no other
    approval from the same turn is still pending -- nudge it to retry the
    gated tool call. Returns a hidden auto-submitting form (loaded via
    hx-trigger="load") if a resume is needed, or "" otherwise.

    Detects "was blocked" by checking if the most recent tool message
    contains the "Waiting for the user to approve" sentinel that
    gate_check() returns (the LLM paraphrases it in its own response,
    so this checks the tool result, not the assistant text). See
    _has_pending_approvals for why resuming also waits for sibling
    approvals in the same turn to resolve first.

    Used to replay the human's *original* message verbatim as a brand-new
    turn. That looked broken two ways: live, the same request visibly
    reappeared a second time in the transcript (hx-swap="beforeend" onto
    .messages-list renders chat_send's own user-bubble again); on reload,
    load_thread_messages persists it as a second, identical HumanMessage in
    the actual LangGraph history, not just a rendering quirk. Sending a
    short fixed continuation phrase instead of the replayed original text
    fixes both -- it reads sensibly as its own turn ("you approved, so I
    nudged it to continue") whether seen live or after a reload, rather
    than looking like the user typed the same thing twice.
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
        from langchain_core.messages import HumanMessage, ToolMessage
        was_blocked = False
        for m in reversed(msgs):
            if isinstance(m, ToolMessage) and "Waiting for the user to approve" in (m.content or ""):
                was_blocked = True
                break
            if isinstance(m, HumanMessage):
                break
        if was_blocked and not _has_pending_approvals(session_id):
            return _resume_nudge_html()
    except Exception:
        pass
    return ""


def _resume_nudge_html() -> str:
    """Hidden auto-submitting form (hx-trigger="load") that nudges the agent
    to continue after an approval, without replaying the human's original
    message (see _resume_if_blocked_html's docstring for why that duplicated
    both the live transcript and the persisted history)."""
    return """<form hx-post="/chat/send" hx-target=".messages-list"
          hx-swap="beforeend" hx-trigger="load" style="display:none">
        <input type="hidden" name="text" value="Continue — access approved.">
    </form>"""


def _resume_domain_approved_html(session_id: str) -> str:
    """Nudge the agent after a domain approval/denial resolves, unless a
    sibling approval from the same turn (another domain, or a capability)
    is still pending.

    Domain blocks happen at the kernel network layer (a raw
    "403 Domain pending approval" HTTP response through the CONNECT proxy,
    see kernel_service/connect_proxy.py), not through gate_check() -- so
    there's no fixed sentinel string in the tool result to detect "was
    blocked" the way _resume_if_blocked_html does for capabilities, and
    whatever tool made the request (curl, browser, fetch) wraps that raw
    HTTP error in its own wording. The domain-approval banner only ever
    renders for a domain kernel actually reported pending for this session
    (see _domain_banner_html), so reaching this handler at all is already
    sufficient evidence a resume is warranted for *this* domain -- the
    remaining question is whether anything else from the same turn is
    still blocked, which _has_pending_approvals answers.
    """
    if not session_id or _has_pending_approvals(session_id):
        return ""
    return _resume_nudge_html()
