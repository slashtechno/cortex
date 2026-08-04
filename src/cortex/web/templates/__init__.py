"""HTML template — GitHub Primer dark, developer-tool aesthetic.

Implements the design system in cortex/PLAN.md:
- Two columns: sidebar (256px, --bg-sidebar) + main (flex:1).
- Messages: 2px color-coded left border + AGENT/YOU label, no card bg.
- Tool calls: terse log blocks (monospace, stacked label:value, inline duration).
- Flat, border-based separation; no heavy shadows; no rounded corners > 6px.
- Icons via Bootstrap Icons (pure CSS font, no JS). No emojis.
- Small CSS-only animations (htmx swaps trigger them; no JS-first reactivity).
"""

from html import escape

# Pre-computed CSS for mode-pill active button (hex colors can't go in f-string CSS).
# Uses a solid accent-blue fill + white text so the selected mode is
# unambiguous at a glance — the previous version only shifted the background
# one shade (page bg -> elevated bg) and text from secondary- to
# primary-gray, which read as barely-there.
_MODE_ACTIVE_CSS = (
    "background: #1f6feb !important; color: #ffffff !important; font-weight: 600 !important;"
)
_MODE_HOVER_CSS = (
    "background: rgba(255,255,255,0.06) !important; color: #c9d1d9 !important;"
)


def h(content: object) -> str:
    return escape(str(content))


def _nav_item(href: str, label: str, icon_name: str, active: bool) -> str:
    from cortex.web.components import icon as _icon
    cls = "Header-link active" if active else "Header-link"
    return (f'<a href="{href}" class="{cls}">{_icon(icon_name, "ic-nav")} '
            f'<span class="nav-text">{label}</span></a>')


def layout(title: str, body: str, user: str | None = None,
             mode_active: str = "", mode_hover: str = "") -> str:
    from cortex.web.components import icon
    is_chat = user and "chat" in title.lower()
    pwa_script = """
<script>
if ('serviceWorker' in navigator) {
    window.addEventListener('load', function() {
        navigator.serviceWorker.register('/static/sw.js');
    });
}
var deferredPrompt = null;
window.addEventListener('beforeinstallprompt', function(e) {
    e.preventDefault();
    deferredPrompt = e;
    var b = document.getElementById('install-btn');
    if (b) b.classList.add('ready');
});
function _isIOS() {
    var ua = navigator.userAgent || navigator.vendor || window.opera;
    return /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
}
function _isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches ||
           window.navigator.standalone === true;
}
function installPWA() {
    if (_isStandalone()) { openInstallModal('already'); return; }
    if (deferredPrompt) {
        deferredPrompt.prompt();
        deferredPrompt.userChoice.then(function(){ deferredPrompt = null; var b=document.getElementById('install-btn'); if(b) b.classList.remove('ready'); });
        return;
    }
    // No native prompt (iOS Safari, Firefox, etc.) — show instructions.
    openInstallModal(_isIOS() ? 'ios' : 'other');
}
function openInstallModal(kind) {
    var m = document.getElementById('install-modal'); if (!m) return;
    var body = document.getElementById('install-modal-body');
    if (kind === 'already') {
        body.innerHTML = '<p>Cortex is already installed and running as an app on this device.</p>';
    } else if (kind === 'ios') {
        body.innerHTML =
            '<p><b>iOS Safari does not prompt automatically.</b></p>' +
            '<ol class="ios-steps">' +
            '<li>Tap the <b>Share</b> button ' +
            '<span class="ios-icon bi bi-square-arrow-up"></span> in the toolbar.</li>' +
            '<li>Choose <b>Add to Home Screen</b>.' +
            '<span class="ios-icon bi bi-plus-square"></span></li>' +
            '<li>Tap <b>Add</b>. Cortex will launch full-screen from the icon.</li>' +
            '</ol>';
    } else {
        body.innerHTML =
            '<p>Install Cortex from your browser menu:</p>' +
            '<ol class="ios-steps">' +
            '<li>Open the browser menu ' +
            '<span class="ios-icon bi bi-three-dots-vertical"></span> (⋮).</li>' +
            '<li>Choose <b>Install app</b> / <b>Install Cortex</b>.</li>' +
            '<li>Confirm. It launches in its own window.</li>' +
            '</ol>';
    }
    m.classList.add('open');
}
function closeInstallModal(){ var m=document.getElementById('install-modal'); if(m) m.classList.remove('open'); }
// Session rename functions
function showRenameForm(sid, currentTitle) {
    document.querySelectorAll('.rename-form-visible').forEach(function(form) {
        form.classList.add('d-none');
        form.classList.remove('rename-form-visible');
        var titleEl = form.previousElementSibling;
        if (titleEl) titleEl.classList.remove('d-none');
    });
    var form = document.getElementById('rename-form-' + sid);
    document.getElementById('title-' + sid).classList.add('d-none');
    form.classList.remove('d-none');
    form.classList.add('rename-form-visible');
    var input = form.querySelector('input[name="title"]');
    input.focus();
    input.select();
}
function hideRenameForm(sid, currentTitle) {
    document.getElementById('title-' + sid).classList.remove('d-none');
    var form = document.getElementById('rename-form-' + sid);
    form.classList.add('d-none');
    form.classList.remove('rename-form-visible');
}
// Mobile sidebar drawer
function toggleSidebar(){ document.body.classList.toggle('sidebar-open'); }
document.addEventListener('click', function(e){
    if (e.target.closest('.drawer-backdrop')) document.body.classList.remove('sidebar-open');
});
// Tool call accordion: click header to toggle, only one open at a time
document.addEventListener('click', function(e) {
    var header = e.target.closest('.tc-head');
    if (!header) return;
    var card = header.closest('.tool-call');
    if (!card) return;
    document.querySelectorAll('.tool-call.open').forEach(function(other) {
        if (other !== card) other.classList.remove('open');
    });
    card.classList.toggle('open');
});
// Supervised browser panel — live view + take/return control
var _browserWs = null;
function toggleBrowserPanel() {
    var panel = document.getElementById('browser-panel');
    if (!panel) return;
    var opening = panel.classList.contains('d-none');
    panel.classList.toggle('d-none');
    if (opening && !_browserWs) connectBrowserStream();
}
function connectBrowserStream() {
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    _browserWs = new WebSocket(proto + '//' + location.host + '/browser/ws?session=' + sessionId);
    _browserWs.binaryType = 'blob';
    var img = document.getElementById('browser-frame');
    var status = document.getElementById('browser-conn-status');
    _browserWs.onopen = function() { if (status) status.textContent = 'connected'; };
    _browserWs.onclose = function() { if (status) status.textContent = 'disconnected'; _browserWs = null; };
    _browserWs.onerror = function() { if (status) status.textContent = 'error'; };
    _browserWs.onmessage = function(evt) {
        if (!img) return;
        if (evt.data instanceof Blob) {
            var url = URL.createObjectURL(evt.data);
            img.src = url;
            img.onload = function() { URL.revokeObjectURL(url); };
        } else {
            try {
                var msg = JSON.parse(evt.data);
                if (msg.error && status) { status.textContent = msg.error; return; }
                var b64 = msg.data || msg.frame || msg.image;
                if (b64) img.src = 'data:image/jpeg;base64,' + b64;
            } catch (e) { /* not JSON, ignore */ }
        }
    };
}
function browserTakeControl() {
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
    var img = document.getElementById('browser-frame');
    if (img) img.classList.add('controllable');
    htmx.ajax('POST', '/browser/take-control', {values: {session_id: sessionId}, target: '#browser-control-badge', swap: 'innerHTML'});
}
function browserReturnControl() {
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
    var img = document.getElementById('browser-frame');
    if (img) img.classList.remove('controllable');
    htmx.ajax('POST', '/browser/return-control', {values: {session_id: sessionId}, target: '#browser-control-badge', swap: 'innerHTML'});
}
document.addEventListener('click', function(e) {
    var img = e.target.closest('#browser-frame.controllable');
    if (!img) return;
    var rect = img.getBoundingClientRect();
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
    var x = (e.clientX - rect.left) * (img.naturalWidth ? img.naturalWidth / rect.width : 1);
    var y = (e.clientY - rect.top) * (img.naturalHeight ? img.naturalHeight / rect.height : 1);
    fetch('/browser/input', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({session_id: sessionId, type: 'click', x: x, y: y}),
    });
});
document.addEventListener('keydown', function(e) {
    var img = document.getElementById('browser-frame');
    if (!img || !img.classList.contains('controllable')) return;
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
    e.preventDefault();
    fetch('/browser/input', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({session_id: sessionId, type: 'key', key: e.key}),
    });
});
</script>"""

    nav = ""
    if user:
        active_page = title.lower()
        nav_items = [
            ("/chat", "Chat", "chat-left-text", "chat" in active_page),
            ("/tasks", "Tasks", "list-task", active_page == "tasks"),
            ("/tools", "Tools", "tools", active_page == "tools"),
            ("/skills", "Skills", "magic", active_page == "skills"),
            ("/memory", "Memory", "database", active_page == "memory"),
            ("/schedule", "Schedule", "clock-history", active_page == "schedule"),
            ("/mcp", "MCP", "plugin", active_page == "mcp"),
            ("/settings", "Settings", "gear", active_page == "settings"),
        ]
        nav_links = "".join(_nav_item(*it) for it in nav_items)
        nav = f"""
<header class="Header" style="background:#010409;border-bottom:1px solid #30363d;position:sticky;top:0;z-index:100">
    <div class="Header-item" style="margin-right:16px">
        <strong style="font-size:14px;font-weight:600;letter-spacing:-0.3px;color:#c9d1d9">Cortex</strong>
    </div>
    <nav class="Header-nav" style="flex:1;display:flex;align-items:center;gap:2px">
        {nav_links}
    </nav>
    <div class="Header-item" style="display:flex;align-items:center;gap:6px">
        <button id="install-btn" class="btn btn-sm btn-icon" title="Install Cortex app" onclick="installPWA()">{icon('download')} <span class="install-label">Install</span></button>
        <a href="/logout" class="btn btn-sm" style="color:#8b949e">Logout</a>
    </div>
</header>"""

    return f"""<!DOCTYPE html>
<html lang="en" data-color-mode="dark" data-dark-theme="dark">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <title>{h(title)} — Cortex</title>
    <link rel="stylesheet" href="https://unpkg.com/@primer/css@21.3.1/dist/primer.css">
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.css">
    <link rel="manifest" href="/static/manifest.json">
    <link rel="apple-touch-icon" href="/static/icon-192.png">
    <link rel="icon" type="image/svg+xml" href="/static/icon.svg">
    <meta name="theme-color" content="#0d1117">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
    <meta name="apple-mobile-web-app-title" content="Cortex">
    <script src="https://unpkg.com/htmx.org@2"></script>
    <script src="https://unpkg.com/htmx-ext-sse@2"></script>
    {pwa_script}
    <style>
        :root {{
            --bg-primary: #0d1117;
            --bg-sidebar: #010409;
            --bg-elevated: #161b22;
            --bg-tertiary: #1c2128;
            --border: #30363d;
            --border-muted: #21262d;
            --text-primary: #c9d1d9;
            --text-secondary: #8b949e;
            --text-muted: #6e7681;
            --accent-blue: #1f6feb;
            --accent-blue-hover: #388bfd;
            --accent-green: #238636;
            --accent-green-hover: #2ea043;
            --danger: #f85149;
            --warning: #d29922;
            --radius-card: 6px;
            --radius-control: 4px;
            --mono: "Menlo", "SFMono-Regular", Consolas, "Liberation Mono", monospace;
        }}
        * {{ box-sizing: border-box; }}
        body {{
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
            background: var(--bg-primary);
            color: var(--text-primary);
            font-size: 13px;
            line-height: 1.5;
            margin: 0;
            min-height: 100dvh;
        }}
        a {{ color: var(--accent-blue); text-decoration: none; }}
        a:hover {{ color: var(--accent-blue-hover); text-decoration: underline; }}
        code, pre {{ font-family: var(--mono); }}
        /* Icons */
        .bi {{ vertical-align: -0.125em; }}
        .ic-nav {{ font-size: 14px; margin-right: 5px; color: var(--text-muted); }}
        .Header-link:hover .ic-nav {{ color: var(--text-primary); }}
        .Header-link.active .ic-nav {{ color: var(--text-primary); }}
        .ic-sm {{ font-size: 12px; }}
        .ic-md {{ font-size: 14px; }}
        /* Header */
        .Header {{
            background: var(--bg-sidebar) !important;
            border-bottom: 1px solid var(--border) !important;
            padding: 0 20px !important;
            height: 44px;
            display: flex !important;
            align-items: center;
            gap: 2px;
        }}
        .Header-link {{
            color: var(--text-secondary) !important;
            padding: 5px 10px !important;
            border-radius: var(--radius-control);
            font-size: 13px !important;
            font-weight: 400 !important;
            display: inline-flex;
            align-items: center;
            border: 1px solid transparent;
        }}
        .Header-link:hover {{ background: var(--bg-elevated) !important; color: var(--text-primary) !important; text-decoration: none !important; }}
        .Header-link.active {{ background: var(--bg-elevated) !important; color: var(--text-primary) !important; border-color: var(--border); }}
        /* Buttons */
        .btn {{
            display: inline-flex; align-items: center; gap: 6px;
            padding: 5px 14px; font-size: 13px; font-weight: 500;
            border: 1px solid var(--border); border-radius: var(--radius-control);
            cursor: pointer; transition: background .12s, border-color .12s, color .12s;
            background: var(--bg-elevated); color: var(--text-primary); text-decoration: none;
        }}
        .btn:hover {{ background: var(--bg-tertiary); color: var(--text-primary); text-decoration: none; }}
        .btn-primary {{ background: var(--accent-green); border-color: var(--accent-green); color: #fff; }}
        .btn-primary:hover {{ background: var(--accent-green-hover); border-color: var(--accent-green-hover); }}
        .btn-sm {{ padding: 3px 10px; font-size: 12px; }}
        /* Chat layout: sidebar + main */
        .chat-layout {{ display: flex; height: calc(100dvh - 44px); }}
        .sidebar {{
            width: 256px; flex-shrink: 0;
            border-right: 1px solid var(--border);
            background: var(--bg-sidebar);
            display: flex; flex-direction: column;
            overflow: hidden;
        }}
        .sidebar-brand {{ padding: 14px 16px 12px; border-bottom: 1px solid var(--border); }}
        .sidebar-brand .app-name {{ font-size: 14px; font-weight: 600; color: var(--text-primary); display: flex; align-items: center; gap: 7px; }}
        .sidebar-brand .app-name .bi {{ font-size: 15px; color: var(--accent-blue); }}
        .sidebar-brand .model-name {{ font-size: 12px; color: var(--text-secondary); margin-top: 3px; margin-left: 22px; font-family: var(--mono); }}
        .sidebar-section-label {{
            padding: 14px 16px 4px; font-size: 10px; font-weight: 600;
            color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.06em;
            display: flex; align-items: center; justify-content: space-between;
        }}
        .sidebar-section-label .btn-icon {{
            background: none; border: none; color: var(--text-muted); cursor: pointer;
            padding: 2px 4px; border-radius: var(--radius-control); font-size: 13px; line-height: 1;
        }}
        .sidebar-section-label .btn-icon:hover {{ color: var(--text-primary); background: var(--bg-elevated); }}
        .sidebar-body {{ flex: 1; overflow-y: auto; padding: 0 8px 8px; }}
        .sidebar-foot {{ border-top: 1px solid var(--border); padding: 8px; }}
        .session-item {{
            display: flex; flex-direction: column;
            padding: 7px 10px; border-radius: var(--radius-card);
            cursor: pointer; margin-bottom: 2px;
            border-left: 2px solid transparent;
            transition: background .1s;
        }}
        .session-item:hover {{ background: var(--bg-elevated); }}
        .session-item.active {{ background: var(--bg-elevated); border-left-color: var(--accent-blue); }}
        .session-title-edit {{ display: block; }}
        .session-item .title {{ font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-primary); }}
        .session-title-edit:hover .title {{ color: var(--accent-blue); }}
        .session-item .meta {{ font-size: 11px; color: var(--text-secondary); margin-top: 2px; }}
        .session-item-actions {{ display: flex; justify-content: space-between; align-items: center; margin-top: 4px; }}
        .btn-delete-session {{ background: none; border: none; color: var(--text-muted); cursor: pointer; padding: 2px 4px; font-size: 11px; border-radius: 3px; opacity: 0; transition: opacity .15s; }}
        .session-item:hover .btn-delete-session {{ opacity: 1; }}
        .btn-delete-session:hover {{ color: var(--danger); }}
        .ctx-link {{
            display: flex; align-items: center; justify-content: space-between;
            padding: 6px 10px; border-radius: var(--radius-control);
            color: var(--text-secondary); font-size: 13px; cursor: pointer;
        }}
        .ctx-link:hover {{ background: var(--bg-elevated); color: var(--text-primary); text-decoration: none; }}
        .ctx-link .count {{ font-size: 11px; color: var(--text-muted); font-family: var(--mono); }}
        /* Main chat area */
        .chat-main {{ flex: 1; display: flex; flex-direction: column; min-width: 0; background: var(--bg-primary); }}
        .chat-header {{
            padding: 9px 24px; background: var(--bg-sidebar);
            border-bottom: 1px solid var(--border); flex-shrink: 0;
            display: flex; align-items: center; gap: 12px;
        }}
        .chat-header .sess-name {{ font-size: 12px; font-weight: 600; color: var(--text-primary); }}
        .chat-header .sess-status {{ display: flex; align-items: center; gap: 5px; margin-top: 2px; }}
        .chat-header .status-dot {{ width: 8px; height: 8px; border-radius: 50%; background: var(--accent-blue); box-shadow: 0 0 0 0 rgba(31,111,235,.5); animation: pulse 2s infinite; }}
        .chat-header .status-label {{ font-size: 10px; color: var(--text-secondary); }}
        .chat-header .mode-wrap {{ margin-left: auto; }}
        @keyframes pulse {{ 0% {{ box-shadow: 0 0 0 0 rgba(31,111,235,.5); }} 70% {{ box-shadow: 0 0 0 5px rgba(31,111,235,0); }} 100% {{ box-shadow: 0 0 0 0 rgba(31,111,235,0); }} }}
        .chat-messages {{ flex: 1; overflow-y: auto; padding: 20px 32px; }}
        .messages-list {{ max-width: 820px; margin: 0 auto; }}
        /* Messages: left-border + label, no cards */
        .msg {{ display: flex; flex-direction: column; margin-bottom: 16px; padding-left: 16px; border-left: 2px solid var(--border); animation: msgIn .15s ease-out; }}
        @keyframes msgIn {{ from {{ opacity:0; transform:translateY(4px); }} to {{ opacity:1; transform:translateY(0); }} }}
        .msg-user {{ border-left-color: var(--text-muted); }}
        .msg-agent {{ border-left-color: var(--accent-blue); }}
        .msg-error {{ border-left-color: var(--danger); }}
        .msg-tool {{ border-left-color: var(--text-muted); }}
        .msg-label {{ font-size: 11px; font-weight: 600; margin-bottom: 4px; }}
        .msg-user .msg-label {{ color: var(--text-muted); }}
        .msg-agent .msg-label {{ color: var(--accent-blue); }}
        .msg-error .msg-label {{ color: var(--danger); }}
        .msg-tool .msg-label {{ color: var(--text-secondary); }}
        .msg-text {{ font-size: 13px; line-height: 1.5; color: var(--text-primary); word-wrap: break-word; }}
        .msg-time {{ font-size: 10px; color: var(--text-secondary); margin-top: 5px; }}
        .msg-error .msg-text {{ color: var(--danger); }}
        /* Tool calls — terse, log-like, indented under agent message */
        .tool-call {{
            margin: 6px 0 6px 18px;
            background: var(--bg-elevated); border: 1px solid var(--border);
            border-radius: var(--radius-control);  /* 4px, no left border accent */
            font-family: var(--mono); max-width: 640px; overflow: hidden;
            transition: border-color .12s;
        }}
        .tool-call:hover {{ border-color: #444c56; }}
        .tc-head {{
            display: flex; align-items: center; gap: 8px;
            padding: 6px 12px; cursor: pointer; user-select: none;
        }}
        .tc-head:hover {{ background: var(--bg-tertiary); }}
        .tc-name {{ font-size: 11px; font-weight: 600; color: var(--accent-blue); }}
        .tc-stat {{ margin-left: auto; font-size: 10px; color: var(--text-secondary); }}
        .tc-loading .tc-stat {{ color: var(--text-muted); }}
        .tc-body {{ display: none; padding: 0 12px 9px; }}
        .tool-call.open .tc-body {{ display: block; animation: msgIn .12s ease-out; }}
        .tc-line {{ font-size: 11px; line-height: 1.6; color: var(--text-secondary); white-space: pre-wrap; word-break: break-word; }}
        .tc-k {{ color: var(--text-muted); }}
        .tc-res .tc-k {{ color: var(--text-primary); }}
        /* Artifacts — sandboxed inline preview (skills/tools render_artifact) */
        .artifact-card {{
            margin: 6px 0 6px 18px;
            background: var(--bg-elevated); border: 1px solid var(--border);
            border-radius: var(--radius-control); max-width: 640px; overflow: hidden;
        }}
        .artifact-card .tc-head {{ cursor: default; }}
        .artifact-frame {{
            display: block; width: 100%; height: 360px; border: 0;
            border-top: 1px solid var(--border); background: #fff;
        }}
        /* Supervised browser panel */
        .browser-panel {{
            border-top: 1px solid var(--border); background: var(--bg-elevated);
            display: flex; flex-direction: column; max-height: 46vh;
        }}
        .browser-panel-head {{
            display: flex; align-items: center; gap: 8px; padding: 6px 12px;
            border-bottom: 1px solid var(--border); font-size: 12px; color: var(--text-secondary);
        }}
        .browser-panel-head .spacer {{ flex: 1; }}
        #browser-frame {{
            width: 100%; flex: 1; min-height: 240px; object-fit: contain;
            background: #1c1c1c; display: block;
        }}
        #browser-frame.controllable {{ cursor: crosshair; outline: 2px solid var(--accent-green); outline-offset: -2px; }}
        /* Thinking indicator */
        .thinking-indicator {{
            padding: 10px 16px; color: var(--text-muted);
            font-size: 12px; display: flex; align-items: center; gap: 8px;
            margin-left: 18px;
        }}
        .thinking-indicator .bi {{ animation: spin 1.1s linear infinite; }}
        @keyframes spin {{ to {{ transform: rotate(360deg); }} }}
        /* Chat input — compact */
        .chat-input {{
            padding: 10px 24px 14px;
            border-top: 1px solid var(--border);
            background: var(--bg-sidebar);
        }}
        .input-row {{ display: flex; gap: 8px; align-items: center; max-width: 820px; margin: 0 auto; }}
        form.input-row {{ margin: 0; }}
        .mode-pill {{
            display: inline-flex; align-items: center; gap: 1px;
            padding: 2px; border-radius: var(--radius-control);
            background: var(--bg-elevated); border: 1px solid var(--border);
            flex-shrink: 0;
        }}
        .mode-pill button {{ font-size: 11px; padding: 3px 9px; border-radius: 3px; border: none; cursor: pointer; background: transparent; color: var(--text-secondary); font-weight: 500; transition: background .12s, color .12s; white-space: nowrap; display: inline-flex; align-items: center; gap: 4px; }}
        .mode-pill button .bi {{ font-size: 11px; }}
        .mode-pill button.active {{ {mode_active} }}
        .mode-pill button:hover:not(.active) {{ {mode_hover} }}
        .chat-input input[type="text"] {{
            flex: 1; padding: 8px 12px; font-size: 13px;
            background: var(--bg-primary); color: var(--text-primary);
            border: 1px solid var(--border); border-radius: var(--radius-control);
            outline: none; transition: border-color .12s; font-family: inherit;
        }}
        .chat-input input[type="text"]:focus {{ border-color: var(--accent-blue); }}
        .model-select {{
            padding: 7px 8px; font-size: 12px; font-family: var(--mono);
            background: var(--bg-primary); color: var(--text-primary);
            border: 1px solid var(--border); border-radius: var(--radius-control);
            outline: none; cursor: pointer; max-width: 200px; flex-shrink: 0;
            transition: border-color .12s;
        }}
        .model-select:hover, .model-select:focus {{ border-color: var(--accent-blue); }}
        .chat-input .btn-send {{
            background: var(--accent-green); border: 1px solid var(--accent-green);
            color: #fff; border-radius: var(--radius-control);
            padding: 7px 16px; font-size: 12px; font-weight: 600; cursor: pointer;
            transition: background .12s; display: inline-flex; align-items: center; gap: 5px;
        }}
        .chat-input .btn-send:hover {{ background: var(--accent-green-hover); border-color: var(--accent-green-hover); }}
        .mode-hint {{ font-size: 10px; color: var(--text-muted); margin-top: 6px; max-width: 820px; margin-left: auto; margin-right: auto; }}
        /* Domain approval banner */
        .domain-banner {{
            max-width: 820px; margin: 8px auto 0;
            background: var(--bg-elevated); border: 1px solid var(--warning);
            border-radius: var(--radius-control); padding: 8px 12px;
            display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
            font-size: 12px;
        }}
        .banner-text {{ color: var(--text-secondary); }}
        .pending-domain {{
            display: inline-flex; align-items: center; gap: 6px;
            background: var(--bg-tertiary); border: 1px solid var(--border);
            border-radius: var(--radius-control); padding: 3px 7px;
            font-family: var(--mono); font-size: 11px; color: var(--text-primary);
        }}
        .btn-approve {{ background: var(--accent-green) !important; color: #fff !important; border: 1px solid var(--accent-green) !important; border-radius: var(--radius-control); padding: 2px 8px !important; font-size: 11px !important; cursor: pointer; font-weight: 600; }}
        .btn-deny {{ background: transparent !important; color: var(--text-secondary) !important; border: 1px solid var(--border) !important; border-radius: var(--radius-control); padding: 2px 8px !important; font-size: 11px !important; cursor: pointer; }}
        /* Empty state */
        .empty {{ text-align: center; padding: 100px 20px; color: var(--text-muted); }}
        .empty-icon {{ font-size: 32px; margin-bottom: 12px; opacity: 0.25; color: var(--text-secondary); }}
        .empty p {{ font-size: 13px; margin: 0; }}
        /* Prose (agent messages) */
        .prose {{ line-height: 1.6; }}
        .msg-text.prose p:first-child {{ margin-top: 0; }}
        .msg-text.prose p:last-child {{ margin-bottom: 0; }}
        .prose p {{ margin: 0 0 8px; }}
        .prose p:last-child {{ margin-bottom: 0; }}
        .prose code {{ background: rgba(110,118,129,0.2); padding: 1px 5px; border-radius: 4px; font-size: 12px; }}
        .prose pre {{ background: var(--bg-tertiary); border: 1px solid var(--border-muted); padding: 10px 14px; border-radius: var(--radius-card); overflow-x: auto; margin: 8px 0; }}
        .prose pre code {{ background: none; padding: 0; }}
        .prose ul, .prose ol {{ margin: 4px 0 8px; padding-left: 20px; }}
        .prose li {{ margin: 2px 0; }}
        .prose h1, .prose h2, .prose h3 {{ margin: 12px 0 6px; color: var(--text-primary); }}
        .prose h1 {{ font-size: 17px; }} .prose h2 {{ font-size: 15px; }} .prose h3 {{ font-size: 14px; }}
        .prose blockquote {{ border-left: 3px solid var(--accent-blue); padding-left: 12px; margin: 8px 0; color: var(--text-secondary); }}
        .prose table {{ width: 100%; border-collapse: collapse; margin: 8px 0; font-size: 12px; }}
        .prose th, .prose td {{ border: 1px solid var(--border); padding: 5px 9px; text-align: left; }}
        .prose th {{ background: var(--bg-tertiary); font-weight: 600; }}
        /* Form elements */
        .form-control {{ margin-bottom: 14px; }}
        .form-control label {{ display: block; font-size: 13px; font-weight: 600; margin-bottom: 5px; color: var(--text-primary); }}
        .form-control input, .form-control select, .form-control textarea {{
            width: 100%; padding: 7px 11px; font-size: 13px;
            background: var(--bg-primary); color: var(--text-primary);
            border: 1px solid var(--border); border-radius: var(--radius-control); outline: none;
        }}
        .form-control input:focus, .form-control select:focus, .form-control textarea:focus {{ border-color: var(--accent-blue); }}
        /* Tables */
        .table-container {{ border: 1px solid var(--border); border-radius: var(--radius-card); overflow: hidden; }}
        table {{ width: 100%; border-collapse: collapse; font-size: 13px; }}
        th {{ background: var(--bg-elevated); font-weight: 600; text-align: left; padding: 7px 12px; color: var(--text-secondary); font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; border-bottom: 1px solid var(--border); }}
        td {{ padding: 7px 12px; border-bottom: 1px solid var(--border-muted); vertical-align: middle; }}
        tr:last-child td {{ border-bottom: none; }}
        tr:hover td {{ background: var(--bg-elevated); }}
        /* Page header */
        .page-header {{ padding: 20px 32px 0; max-width: 960px; margin: 0 auto; }}
        .page-header h1 {{ font-size: 20px; font-weight: 600; margin: 0 0 6px; }}
        .page-header p {{ font-size: 13px; color: var(--text-secondary); margin: 0; }}
        .page-content {{ padding: 18px 32px; max-width: 960px; margin: 0 auto; }}
        .page-section {{ margin-bottom: 28px; }}
        .page-section h2 {{ font-size: 15px; font-weight: 600; margin: 0 0 12px; padding-bottom: 7px; border-bottom: 1px solid var(--border); }}
        .card-box {{ background: var(--bg-elevated); border: 1px solid var(--border); border-radius: var(--radius-card); padding: 18px; max-width: 520px; margin: 0 auto; }}
        .readonly-field {{ font-size: 13px; color: var(--text-secondary); background: var(--bg-primary); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 7px 11px; display: flex; align-items: center; gap: 7px; }}
        .readonly-field .bi {{ color: var(--accent-blue); }}
        /* Status badges */
        .badge {{ display: inline-flex; align-items: center; gap: 4px; padding: 0 7px; font-size: 11px; font-weight: 500; border-radius: 20px; line-height: 18px; border: 1px solid; }}
        .badge-success {{ background: rgba(35,134,54,0.15); color: #3fb950; border-color: rgba(35,134,54,0.4); }}
        .badge-danger {{ background: rgba(248,81,73,0.15); color: var(--danger); border-color: rgba(248,81,73,0.4); }}
        .badge-warning {{ background: rgba(210,153,34,0.15); color: var(--warning); border-color: rgba(210,153,34,0.4); }}
        .badge-blue {{ background: rgba(31,111,235,0.15); color: var(--accent-blue); border-color: rgba(31,111,235,0.4); }}
        /* Vault UI */
        .vault-masked {{ font-family: var(--mono); font-size: 12px; color: var(--text-secondary); }}
        .btn-reveal {{ background: none; border: none; cursor: pointer; padding: 2px 5px; font-size: 12px; color: var(--text-muted); border-radius: var(--radius-control); vertical-align: middle; }}
        .btn-reveal:hover {{ color: var(--text-primary); }}
        /* Flash messages */
        .flash {{ padding: 9px 12px; border-radius: var(--radius-control); font-size: 12px; margin-bottom: 10px; border: 1px solid; }}
        .flash-success {{ background: rgba(35,134,54,0.1); border-color: var(--accent-green); color: #3fb950; }}
        .flash-error {{ background: rgba(248,81,73,0.1); border-color: var(--danger); color: var(--danger); }}
        /* Destroy button */
        .btn-destroy {{ background: transparent !important; color: var(--danger) !important; border: 1px solid var(--danger) !important; padding: 2px 9px !important; border-radius: var(--radius-control); font-size: 11px !important; cursor: pointer; font-weight: 500; line-height: 1.6; }}
        .btn-destroy:hover {{ background: rgba(248,81,73,0.12) !important; }}
        .btn-sm {{ padding: 3px 10px !important; font-size: 12px !important; }}
        button.btn-destroy.btn-sm {{ padding: 2px 8px !important; font-size: 11px !important; }}
        .htmx-request .htmx-indicator {{ opacity: 1; }}
        .htmx-request.htmx-swapping {{ opacity: 0.5; }}
        .d-none {{ display: none !important; }}
        /* Dark theme overrides for Primer CSS */
        html[data-color-mode="dark"][data-dark-theme="dark"] {{
            color-scheme: dark;
            --color-canvas-default: #0d1117;
            --color-canvas-subtle: #161b22;
            --color-canvas-inset: #161b22;
            --color-canvas-overlay: #1c2128;
            --color-fg-default: #c9d1d9;
            --color-fg-muted: #8b949e;
            --color-fg-subtle: #6e7681;
            --color-fg-on-emphasis: #ffffff;
            --color-border-default: #30363d;
            --color-border-muted: #21262d;
            --color-border-subtle: rgba(240, 246, 252, 0.1);
            --color-accent-fg: #1f6feb;
            --color-accent-emphasis: #388bfd;
            --color-btn-bg: #161b22;
            --color-btn-hover-bg: #1c2128;
            --color-btn-primary-bg: #238636;
            --color-btn-primary-hover-bg: #2ea043;
            --color-btn-primary-text: #ffffff;
            --color-btn-text: #c9d1d9;
            --color-input-bg: #0d1117;
            --color-input-border: #30363d;
            --color-input-text: #c9d1d9;
            --color-input-placeholder: #6e7681;
            --color-success-fg: #3fb950;
            --color-danger-fg: #f85149;
            --color-attention-fg: #d29922;
        }}
        html[data-color-mode="dark"] body {{ background-color: var(--bg-primary) !important; color: var(--text-primary) !important; }}
        html[data-color-mode="dark"] .Header, html[data-color-mode="dark"] header.Header {{ background: var(--bg-sidebar) !important; color: var(--text-primary) !important; border-color: var(--border) !important; }}
        html[data-color-mode="dark"] .form-control,
        html[data-color-mode="dark"] .form-control input,
        html[data-color-mode="dark"] .form-control select,
        html[data-color-mode="dark"] .form-control textarea,
        html[data-color-mode="dark"] input[type="text"],
        html[data-color-mode="dark"] input[type="password"],
        html[data-color-mode="dark"] input[type="number"],
        html[data-color-mode="dark"] input[type="email"] {{
            background-color: var(--bg-primary) !important; color: var(--text-primary) !important;
            border-color: var(--border) !important; box-shadow: none !important;
        }}
        html[data-color-mode="dark"] .form-control label {{ color: var(--text-primary) !important; }}
        html[data-color-mode="dark"] .form-control input::placeholder {{ color: var(--text-muted) !important; }}
        html[data-color-mode="dark"] input:focus {{ border-color: var(--accent-blue) !important; outline: none !important; }}
        html[data-color-mode="dark"] .btn {{ color: var(--text-primary) !important; }}
        html[data-color-mode="dark"] .btn-primary,
        html[data-color-mode="dark"] button[type="submit"]:not(.btn-destroy):not(.btn-approve):not(.btn-deny):not(.btn-send) {{
            background: var(--accent-green) !important; border-color: var(--accent-green) !important; color: #ffffff !important;
        }}
        html[data-color-mode="dark"] button[type="submit"]:not(.btn-destroy):not(.btn-approve):not(.btn-deny):not(.btn-send):hover {{
            background: var(--accent-green-hover) !important; border-color: var(--accent-green-hover) !important;
        }}
        /* Mode-pill buttons override submit styling */
        html[data-color-mode="dark"] .mode-pill button[type="submit"] {{ background: transparent !important; color: var(--text-secondary) !important; border-color: transparent !important; }}
        html[data-color-mode="dark"] .mode-pill button[type="submit"].active {{ background: #1f6feb !important; color: #ffffff !important; font-weight: 600 !important; border-color: transparent !important; }}
        html[data-color-mode="dark"] .mode-pill button[type="submit"]:hover:not(.active) {{ background: rgba(255,255,255,0.06) !important; color: var(--text-primary) !important; }}
        html[data-color-mode="dark"] .Header-link, html[data-color-mode="dark"] .Header-nav {{ color: var(--text-secondary) !important; }}
        html[data-color-mode="dark"] .Header-link:hover {{ color: var(--text-primary) !important; }}
        /* Thinking badge in sidebar brand */
        .think-badge {{ font-size: 10px; color: var(--text-secondary); background: var(--bg-elevated); border: 1px solid var(--border); border-radius: 20px; padding: 0 6px; margin-left: 2px; display: inline-flex; align-items: center; gap: 3px; vertical-align: middle; }}
        .think-badge .bi {{ font-size: 10px; color: var(--accent-blue); }}
        .think-badge.off {{ color: var(--text-muted); }}
        .think-badge.off .bi {{ color: var(--text-muted); }}
        /* Install button + icon buttons */
        .btn-icon {{ display: inline-flex; align-items: center; gap: 5px; background: transparent; border: 1px solid var(--border); color: var(--text-secondary); }}
        .btn-icon:hover {{ background: var(--bg-elevated); color: var(--text-primary); }}
        #install-btn {{ opacity: 0.65; }}
        #install-btn.ready {{ opacity: 1; border-color: var(--accent-blue); color: var(--accent-blue); }}
        /* Mobile sidebar drawer */
        .drawer-toggle {{ display: none; width: 32px; height: 32px; align-items: center; justify-content: center; background: none; border: none; color: var(--text-secondary); cursor: pointer; border-radius: var(--radius-control); }}
        .drawer-toggle:hover {{ background: var(--bg-elevated); color: var(--text-primary); }}
        .drawer-backdrop {{ display: none; position: fixed; inset: 0; background: rgba(1,4,9,0.6); z-index: 40; }}
        .chat-layout .sidebar {{ transition: transform .2s ease; }}
        /* Modal */
        .modal {{ display: none; position: fixed; inset: 0; z-index: 200; }}
        .modal.open {{ display: block; }}
        .modal-backdrop {{ position: absolute; inset: 0; background: rgba(1,4,9,0.7); }}
        .modal-card {{ position: relative; max-width: 420px; margin: 80px auto 0; background: var(--bg-elevated); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: 0 12px 32px rgba(0,0,0,.5); }}
        .modal-head {{ display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid var(--border); font-size: 14px; font-weight: 600; color: var(--text-primary); }}
        .modal-head .bi {{ color: var(--accent-blue); margin-right: 6px; }}
        .modal-x {{ background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: 16px; padding: 2px 6px; border-radius: var(--radius-control); }}
        .modal-x:hover {{ color: var(--text-primary); background: var(--bg-tertiary); }}
        .modal-body {{ padding: 16px; font-size: 13px; color: var(--text-primary); }}
        .modal-body p {{ margin: 0 0 10px; }}
        .ios-steps {{ margin: 0; padding-left: 20px; }}
        .ios-steps li {{ margin: 8px 0; line-height: 1.5; }}
        .ios-icon {{ color: var(--accent-blue); margin: 0 2px; font-size: 14px; }}
        /* Responsive — mobile off-canvas sidebar */
        @media (max-width: 768px) {{
            .chat-layout {{ position: relative; }}
            .sidebar {{ position: fixed; top: 44px; left: 0; bottom: 0; width: 280px; transform: translateX(-100%); z-index: 50; box-shadow: 4px 0 16px rgba(0,0,0,0.4); }}
            body.sidebar-open .sidebar {{ transform: translateX(0); }}
            body.sidebar-open .drawer-backdrop {{ display: block; }}
            .drawer-backdrop {{ display: none; }}
            .drawer-toggle {{ display: inline-flex; }}
            .chat-messages {{ padding: 14px; }}
            .chat-input {{ padding: 10px 14px 14px; }}
            .chat-header {{ padding: 8px 14px; }}
            .page-header {{ padding: 16px 16px 0; }}
            .page-content {{ padding: 16px; }}
            .nav-text {{ display: none; }}
            .Header-link {{ padding: 5px 8px !important; }}
            .install-label {{ display: none; }}
            .mode-pill button .lbl {{ display: none; }}  /* icon-only mode pill on narrow */
            .model-select {{ max-width: 128px; }}
            .btn-send .lbl {{ display: none; }}  /* icon-only send on narrow */
            .msg {{ padding-left: 12px; }}
            .tool-call {{ margin-left: 12px; }}
        }}
    </style>
</head>
<body>
    {nav}
    <main>
        {body}
    </main>
    <div id="install-modal" class="modal" aria-hidden="true">
        <div class="modal-backdrop" onclick="closeInstallModal()"></div>
        <div class="modal-card" role="dialog" aria-modal="true">
            <div class="modal-head">
                <span>{icon('box-arrow-down')} Install Cortex</span>
                <button class="modal-x" onclick="closeInstallModal()" aria-label="Close">{icon('x')}</button>
            </div>
            <div id="install-modal-body" class="modal-body"></div>
        </div>
    </div>
</body>
</html>"""