"""HTML layout — the shell every page renders inside.

CSS lives in web/static/app.css, JS in web/static/app.js. Every page
should theme through app.css's :root custom properties -- a color that
also needs restating here, in a route file, or anywhere else outside that
one file is a maintenance trap (see git history: the mode-pill active
color drifted out of sync with app.css exactly this way once already).
"""

from html import escape
import hashlib
from pathlib import Path

_STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


def _asset_v(name: str) -> str:
    """Short content hash of a static file, for cache-busting its URL.

    Appended as ?v=<hash> to our own app.css/app.js so a deploy that changes
    the file changes its URL -- forcing browsers to fetch the new copy even
    if they cached the old one under a still-fresh Cache-Control. Cache
    headers can't retroactively expire an already-cached response; only a URL
    change can. Falls back to "dev" if the file can't be read.
    """
    try:
        return hashlib.md5((_STATIC_DIR / name).read_bytes()).hexdigest()[:8]
    except Exception:
        return "dev"


# Computed once at import: the app's own assets don't change within a process.
_APP_CSS_V = _asset_v("app.css")
_APP_JS_V = _asset_v("app.js")



def h(content: object) -> str:
    """HTML-escape a value for safe insertion into templates."""
    return escape(str(content))


def _nav_item(href: str, label: str, icon_name: str, active: bool) -> str:
    from cortex.web.components import icon as _icon
    cls = "Header-link active" if active else "Header-link"
    return (f'<a href="{href}" class="{cls}">{_icon(icon_name, "ic-nav")} '
            f'<span class="nav-text">{label}</span></a>')


def layout(title: str, body: str, user: str | None = None) -> str:
    """
    Render the full HTML page shell.

    Args:
        title:      Page title (shown in browser tab).
        body:       HTML content for the <main> element.
        user:       Logged-in username, or None for login page.
    """
    from cortex.web.components import icon, modal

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
<header class="Header">
    <div class="Header-item" style="margin-right:16px">
        <strong style="font-size:14px;font-weight:600;letter-spacing:-0.3px;color:#c9d1d9">Cortex</strong>
    </div>
    <nav class="Header-nav" style="flex:1;display:flex;align-items:center;gap:2px">
        {nav_links}
    </nav>
    <div class="Header-item" style="display:flex;align-items:center;gap:6px">
        <button id="install-btn" class="btn btn-sm btn-icon" title="Install Cortex app" onclick="installPWA()">
            {icon('download')} <span class="install-label">Install</span>
        </button>
        <a href="/logout" class="btn btn-sm" style="color:var(--text-secondary)">Logout</a>
    </div>
</header>"""

    return f"""<!DOCTYPE html>
<html lang="en" data-color-mode="dark" data-dark-theme="dark">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <title>{h(title)} — Cortex</title>
    <link rel="stylesheet" href="/static/vendor/primer.css">
    <link rel="stylesheet" href="/static/vendor/bootstrap-icons/bootstrap-icons.css">
    <link rel="stylesheet" href="/static/app.css?v={_APP_CSS_V}">
    <link rel="manifest" href="/static/manifest.json">
    <link rel="apple-touch-icon" href="/static/icon-192.png">
    <link rel="icon" type="image/svg+xml" href="/static/icon.svg">
    <meta name="theme-color" content="#0d1117">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
    <meta name="apple-mobile-web-app-title" content="Cortex">
    <script src="/static/vendor/htmx.min.js" defer></script>
    <script src="/static/vendor/htmx-ext-sse.js" defer></script>
    <script src="/static/app.js?v={_APP_JS_V}" defer></script>
</head>
<body hx-boost="true">
    {nav}
    <main>{body}</main>
    {modal("install-modal", "box-arrow-down", "Install Cortex")}
    {modal("real-browser-modal", "robot", "Real browser mode", '''
        <p>Drives your real logged-in browser via CDP. No allowlist — the risk-gate and
        you watching are the safeguards.</p>
        <p>Enable: <code>&lt;browser&gt;://inspect/#remote-debugging</code>, or relaunch
        with <code>--remote-debugging-port=9222</code>. Verify at
        <code>chrome://inspect/#devices</code>.</p>
    ''')}
</body>
</html>"""
