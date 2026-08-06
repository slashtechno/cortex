"""HTML layout — the shell every page renders inside.

CSS lives in web/static/app.css, JS in web/static/app.js.
Dynamic CSS (mode-pill active/hover colours) is injected per-request
since the colour values are computed in Python (hex colours can't go in
f-string CSS).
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

# Pre-computed CSS for mode-pill buttons.  These must be in the HTML (not
# loaded from app.css) because the values are hex colours determined at
# Python runtime — CSS custom properties can't be used in
# button[style*="..."] attribute selectors.
_MODE_ACTIVE_CSS = (
    "background: #1f6feb !important; color: #ffffff !important; font-weight: 600 !important;"
)
_MODE_HOVER_CSS = (
    "background: rgba(255,255,255,0.06) !important; color: #c9d1d9 !important;"
)


def h(content: object) -> str:
    """HTML-escape a value for safe insertion into templates."""
    return escape(str(content))


def _nav_item(href: str, label: str, icon_name: str, active: bool) -> str:
    from cortex.web.components import icon as _icon
    cls = "Header-link active" if active else "Header-link"
    return (f'<a href="{href}" class="{cls}">{_icon(icon_name, "ic-nav")} '
            f'<span class="nav-text">{label}</span></a>')


def layout(title: str, body: str, user: str | None = None,
           mode_active: str = "", mode_hover: str = "") -> str:
    """
    Render the full HTML page shell.

    Args:
        title:      Page title (shown in browser tab).
        body:       HTML content for the <main> element.
        user:       Logged-in username, or None for login page.
        mode_active:  Per-mode CSS for active mode-pill button (set by callers).
        mode_hover:   Per-mode CSS for hover mode-pill button (set by callers).
    """
    from cortex.web.components import icon

    # Mode-pill overrides injected as a tiny scoped <style> — kept inline
    # because the colour values come from Python strings above.
    _mode_pill_css = f"""
<style>
.mode-pill button.active {{ {mode_active} }}
.mode-pill button:hover:not(.active) {{ {mode_hover} }}
</style>"""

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
    {_mode_pill_css}
</head>
<body hx-boost="true">
    {nav}
    <main>{body}</main>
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
