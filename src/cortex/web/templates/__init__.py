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


# Hand-drawn per-item nav icons (not bootstrap-icons' generic glyphs) --
# each shape is meaningfully tied to its page, not a placeholder (star for
# skills, plain circle for schedule, etc. were flagged and replaced).
_RAIL_ICONS = {
    "chat": '<path d="M4 5.5A2.5 2.5 0 016.5 3h11A2.5 2.5 0 0120 5.5v8A2.5 2.5 0 0117.5 16H9l-4 4v-4h-.5A2.5 2.5 0 012 13.5v-8z"/>',
    "tasks": '<path d="M4 6l1.6 1.6L8.5 4.5"/><line x1="11" y1="6" x2="20" y2="6"/><path d="M4 13l1.6 1.6L8.5 11.5"/><line x1="11" y1="13" x2="20" y2="13"/><path d="M4 20l1.6 1.6L8.5 18.5"/><line x1="11" y1="20" x2="20" y2="20"/>',
    "tools": '<path d="M14.7 6.3a1 1 0 010 1.4l-9 9a1 1 0 01-1.4 0l-1-1a1 1 0 010-1.4l9-9a1 1 0 011.4 0zM13 5l1.5-3 1.5 3 3 1.5-3 1.5-1.5 3-1.5-3-3-1.5z"/><circle cx="18" cy="18" r="2"/>',
    "skills": '<path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4L12 3z"/><path d="M19 14l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z"/>',
    "memory": '<ellipse cx="12" cy="5.5" rx="7" ry="2.5"/><path d="M5 5.5v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6"/><path d="M5 11.5v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6"/>',
    "schedule": '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2"/><path d="M9 2h6"/>',
    "mcp": '<rect x="3" y="8.5" width="8" height="7" rx="3.5"/><rect x="13" y="8.5" width="8" height="7" rx="3.5"/><line x1="9.5" y1="12" x2="14.5" y2="12"/>',
    "settings": '<circle cx="12" cy="12" r="3"/><path d="M19.4 13.5a1.7 1.7 0 000-3l-1-.2a6.9 6.9 0 00-.7-1.7l.6-.9a1.7 1.7 0 00-2.4-2.4l-.9.6a6.9 6.9 0 00-1.7-.7l-.2-1a1.7 1.7 0 00-3 0l-.2 1a6.9 6.9 0 00-1.7.7l-.9-.6a1.7 1.7 0 00-2.4 2.4l.6.9a6.9 6.9 0 00-.7 1.7l-1 .2a1.7 1.7 0 000 3l1 .2c.15.6.4 1.17.7 1.7l-.6.9a1.7 1.7 0 002.4 2.4l.9-.6c.53.3 1.1.55 1.7.7l.2 1a1.7 1.7 0 003 0l.2-1c.6-.15 1.17-.4 1.7-.7l.9.6a1.7 1.7 0 002.4-2.4l-.6-.9c.3-.53.55-1.1.7-1.7z"/>',
}


def _rail_svg(name: str) -> str:
    return (f'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" '
            f'stroke-linecap="round" stroke-linejoin="round">{_RAIL_ICONS[name]}</svg>')


def _rail_link(href: str, label: str, icon_key: str, active: bool) -> str:
    cls = "rail-link active" if active else "rail-link"
    return (f'<a href="{href}" class="{cls}">{_rail_svg(icon_key)} '
            f'<span class="nav-text">{label}</span></a>')


def layout(title: str, body: str, user: str | None = None, sidebar_extra: str = "") -> str:
    """
    Render the full HTML page shell.

    Args:
        title:         Page title (shown in browser tab).
        body:          HTML content for the <main> element.
        user:          Logged-in username, or None for login page.
        sidebar_extra: Extra content appended below the nav, inside the
                        SAME sidebar column -- currently only the chat
                        page's session list/context links. Passing this in
                        (rather than the chat page rendering its own
                        second sidebar next to the nav) is what keeps this
                        a single Notion/Linear-style sidebar instead of two
                        panels glued together side by side.
    """
    from cortex.web.components import icon, modal, BRAND_MARK

    rail = ""
    if user:
        active_page = title.lower()
        # Tools and MCP are config surfaces touched occasionally, not daily-use
        # like Sessions -- they live under Settings (see settings.py's
        # "Advanced" section) rather than competing for space in this rail.
        # Still their own full pages/routes, just reached from Settings
        # instead of the primary nav.
        nav_items = [
            ("/chat", "Chat", "chat", "chat" in active_page),
            ("/tasks", "Tasks", "tasks", active_page == "tasks"),
            ("/skills", "Skills", "skills", active_page == "skills"),
            ("/memory", "Memory", "memory", active_page == "memory"),
            ("/schedule", "Schedule", "schedule", active_page == "schedule"),
            ("/settings", "Settings", "settings", active_page in ("settings", "tools", "mcp")),
        ]
        nav_links = "".join(_rail_link(*it) for it in nav_items)
        extra = (f'<div class="rail-divider"></div><div class="rail-extra">{sidebar_extra}</div>'
                 if sidebar_extra else '<div class="rail-spacer"></div>')
        # Single-user, self-hosted -- no account switcher or avatar here on
        # purpose, just the one action ("log out") that actually exists.
        rail = f"""
<aside class="rail">
    <div class="rail-brand">{BRAND_MARK}<span class="rail-brand-name">Cortex</span></div>
    <nav class="rail-nav">{nav_links}</nav>
    {extra}
    <div class="rail-foot">
        <button id="install-btn" class="rail-link" title="Install Cortex app" onclick="installPWA()">
            {icon('download')} <span class="nav-text install-label">Install</span>
        </button>
        <a href="/logout" class="rail-link">{icon('box-arrow-right')} <span class="nav-text">Log out</span></a>
    </div>
</aside>"""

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
    <div class="app-shell">
        {rail}
        <main class="shell-main">{body}</main>
    </div>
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
