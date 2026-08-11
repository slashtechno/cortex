"""UI component partials — GitHub Primer dark, developer-tool aesthetic.

Design rules (see cortex/PLAN.md):
- No avatars / profile pictures / icon circles for agent or user.
- No background cards behind messages — a 2px color-coded left border + a
  short caps text label (AGENT / YOU) is the only separation.
- Tool calls are terse, log-like: tool name on top, stacked `label: value`
  lines below, duration inline with status. Monospace throughout.
- No emojis. Icons come from Bootstrap Icons (pure CSS font, no JS).
"""

from html import escape
import markdown as md_lib
import re


_ALLOWED_TAGS = {"p", "br", "strong", "em", "code", "pre", "ul", "ol", "li", "a",
                 "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "hr",
                 "table", "thead", "tbody", "tr", "th", "td"}

# App-wide brand mark -- a node graph standing in for "cortex" (a network of
# connected units), used on the sidebar and the login page in place of the
# generic bootstrap cpu-fill icon every other dev-tool dashboard also uses.
# currentColor so it follows whatever text color wraps it -- see app.css's
# --ink-bright token, the one place color is used for "this is Cortex" brand
# identity rather than decoration or a functional affordance.
BRAND_MARK = (
    '<svg class="brand-mark" viewBox="0 0 24 24" fill="none" width="16" height="16" '
    'style="vertical-align:-3px">'
    '<circle cx="12" cy="5.5" r="1.8" fill="currentColor"/>'
    '<circle cx="5.5" cy="13" r="1.8" fill="currentColor" fill-opacity="0.75"/>'
    '<circle cx="18.5" cy="13" r="1.8" fill="currentColor" fill-opacity="0.75"/>'
    '<circle cx="12" cy="19" r="1.4" fill="currentColor" fill-opacity="0.5"/>'
    '<path d="M12 7.3 L5.5 11.2 M12 7.3 L18.5 11.2 M7 14.6 L11 17.5 M17 14.6 L13 17.5" '
    'stroke="currentColor" stroke-width="1" stroke-opacity="0.4" stroke-linecap="round"/>'
    '</svg>'
)


def _render_markdown(text: str) -> str:
    """Render markdown to safe HTML."""
    html = md_lib.markdown(
        text,
        # nl2br: a model's single newline (common for short line-separated
        # output like lists of facts) is otherwise not a CommonMark line
        # break at all -- it gets swallowed into one run-on paragraph. That
        # was the actual "linebreaks look broken" bug, not just a streaming
        # artifact -- reproduced even after the "done" render.
        extensions=["fenced_code", "codehilite", "tables", "nl2br"],
        output_format="html5",
    )
    html = re.sub(r'<(/?)script[^>]*>', '', html, flags=re.IGNORECASE)
    html = re.sub(r' on\w+=(?:"[^"]*"|\'[^\']*\'|[^\s>]*)', '', html, flags=re.IGNORECASE)
    html = re.sub(r'</?(\w+)[^>]*>',
                  lambda m: m.group(0) if m.group(1).lower() in _ALLOWED_TAGS else '',
                  html)
    return html


def _fmt_ts(ts: str | None) -> str:
    """Best-effort short timestamp 'HH:MM' from an ISO string."""
    if not ts:
        return ""
    s = ts
    # ISO 8601 → take the time portion
    if "T" in s:
        s = s.split("T")[1]
    return s[:5] if len(s) >= 5 else s


def relative_time(iso: str | None) -> str:
    """Render an ISO timestamp as a short relative string (e.g. '2h ago')."""
    if not iso:
        return ""
    try:
        from datetime import datetime, timezone
        ts = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        delta = (datetime.now(timezone.utc) - ts).total_seconds()
        if delta < 45:
            return "just now"
        if delta < 3600:
            return f"{int(delta // 60)}m ago"
        if delta < 86400:
            return f"{int(delta // 3600)}h ago"
        if delta < 604800:
            return f"{int(delta // 86400)}d ago"
        return ts.strftime("%b %d")
    except Exception:
        return iso[:10] if iso else ""


def _truncate(s: str, n: int) -> str:
    s = s.strip()
    return s if len(s) <= n else s[:n] + "…"


def _attrs(attrs: dict) -> str:
    """Render a dict of extra HTML attributes -- lets callers pass hx-*,
    onclick, etc. without every component needing its own kwargs for each
    one. Keys with underscores become dashes (hx_target -> hx-target),
    matching how htmx attributes are usually typed."""
    return "".join(f' {k.replace("_", "-")}="{h(v)}"' for k, v in attrs.items() if v is not None)


def btn(label: str, *, variant: str = "secondary", type: str = "button",
        icon_name: str | None = None, cls: str = "", size: str = "", **attrs) -> str:
    """A button or link styled per the shared .btn family (see app.css's
    Buttons section) -- the single place that decides what a button looks
    like, so a page can't drift into its own hand-rolled button style the
    way Settings' vault "Set" buttons and Memory's rename "Save" did before
    this existed (both were relying on a since-removed legacy CSS shim to
    even get a background color).

    variant: "secondary" (default, .btn) | "primary" (.btn-primary) |
             "danger" (.btn-destroy)
    type:    "button" | "submit" -- ignored if href is passed (renders <a>)
    size:    "" (default 34px) | "sm" (.btn-sm, 26px)
    Extra **attrs become HTML attributes (hx-post=..., onclick=..., etc).
    """
    variant_cls = {"secondary": "btn", "primary": "btn btn-primary", "danger": "btn-destroy"}[variant]
    size_cls = "btn-sm" if size == "sm" else ""
    classes = " ".join(c for c in (variant_cls, size_cls, cls) if c)
    inner = (f'{icon(icon_name)} ' if icon_name else "") + h(label)
    href = attrs.pop("href", None)
    if href is not None:
        return f'<a href="{h(href)}" class="{classes}"{_attrs(attrs)}>{inner}</a>'
    return f'<button type="{h(type)}" class="{classes}"{_attrs(attrs)}>{inner}</button>'


def icon_btn(icon_name: str, title: str, *, type: str = "button", cls: str = "", **attrs) -> str:
    """Icon-only button -- row actions (rename, delete) that should read as
    quiet affordances, not CTAs. Pass cls="row-action" to fade it in only on
    row hover (see .hover-row in app.css); omit it for one that should
    always show (e.g. a reveal/eye toggle)."""
    classes = " ".join(c for c in ("btn-icon-session", cls) if c)
    return f'<button type="{h(type)}" class="{classes}" title="{h(title)}"{_attrs(attrs)}>{icon(icon_name)}</button>'


def checkbox(name: str, value: str = "", *, id: str = "", cls: str = "", **attrs) -> str:
    """Custom-styled checkbox (see app.css) -- appearance:none + an accent
    check glyph, not the bare browser default square that read as visibly
    disconnected from the rest of the palette. Shared by every bulk-select
    table instead of each page hand-rolling <input type=checkbox> and
    relying on a page-specific selector to style it."""
    id_attr = f' id="{h(id)}"' if id else ""
    classes = " ".join(c for c in ("cx-checkbox", cls) if c)
    return f'<input type="checkbox" class="{classes}" name="{h(name)}" value="{h(value)}"{id_attr}{_attrs(attrs)}>'


def bulk_bar(*, bar_id: str, count_id: str, delete_url: str,
             include_selector: str, target_id: str, confirm_text: str) -> str:
    """Bulk-action bar for a checkbox-selectable table -- appears once >=1
    row is checked (see app.js's updateBulkBar), sits wherever the caller
    places it. Deliberately placed *above* the table by every current
    caller: below it (where this originally lived) meant selecting rows
    near the top of a long table, then having to scroll past the whole
    table to find the button that acts on them. One generic implementation
    shared by Sessions and Facts instead of two near-identical hand-rolled
    bars. The route on the other end must return a fresh copy of this same
    bar as an hx-swap-oob (see memory.py) so it resets after a delete.
    """
    return f"""<div id="{h(bar_id)}" class="bulk-bar" style="display:none">
        <span id="{h(count_id)}">0 selected</span>
        <button type="button" class="btn-sm" hx-post="{h(delete_url)}"
                hx-include="{h(include_selector)}" hx-target="{h(target_id)}" hx-swap="innerHTML"
                hx-confirm="{h(confirm_text)}">Delete selected</button>
    </div>"""


__all__ = ["h", "icon", "relative_time", "message", "tool_call", "artifact_card", "empty",
           "model_option", "attachment_chip", "btn", "icon_btn", "checkbox", "bulk_bar"]


def h(content: object) -> str:
    return escape(str(content))


# Bootstrap Icons — pure CSS font, no JS. Use as: icon("gear", "ic-sm")
_ICON_CACHE: dict[str, str] = {}


def icon(name: str, cls: str = "") -> str:
    """Return a Bootstrap Icons span. `cls` adds extra classes (e.g. 'ic-sm')."""
    key = (name, cls)
    if key not in _ICON_CACHE:
        _ICON_CACHE[key] = f'<i class="bi bi-{escape(name)}{(" " + cls) if cls else ""}"></i>'
    return _ICON_CACHE[key]


def modal(id: str, title_icon: str, title: str, body_html: str = "") -> str:
    """A closeable modal shell -- backdrop + card + head (icon, title, X) +
    body. `body_html` is static content baked in server-side; pass "" for a
    modal whose body gets filled by JS at open time (id + '-body' is the
    hook, see openInstallModal in app.js for that pattern). Close via
    closeModal('<id>') (app.js) from anywhere, including onclick handlers
    inside body_html."""
    return f"""<div id="{id}" class="modal" aria-hidden="true">
        <div class="modal-backdrop" onclick="closeModal('{id}')"></div>
        <div class="modal-card" role="dialog" aria-modal="true">
            <div class="modal-head">
                <span>{icon(title_icon)} {title}</span>
                <button class="modal-x" onclick="closeModal('{id}')" aria-label="Close">{icon('x')}</button>
            </div>
            <div id="{id}-body" class="modal-body">{body_html}</div>
        </div>
    </div>"""


def message(content: str, role: str = "user", ts: str | None = None) -> str:
    """Chat message — left-border + label, no card background.

    role: "user" | "assistant" | "tool" | "error"
    ts:   optional ISO timestamp; rendered as 10px 'HH:MM' below the text.
    """
    cls = {
        "user": "msg msg-user",
        "assistant": "msg msg-agent",
        "tool": "msg msg-tool",
        "error": "msg msg-error",
    }.get(role, "msg msg-user")
    label = {
        "user": "YOU",
        "assistant": "AGENT",
        "tool": "TOOL",
        "error": "ERROR",
    }.get(role, role.upper())

    if role == "error":
        # A retry re-nudges the agent (same silent-continue mechanism as
        # approval resume, see chat/partials._resume_nudge_html) rather than
        # making the user retype whatever they originally asked -- an
        # interruption (server restart, dropped connection) isn't something
        # they should have to remember and re-explain.
        body = (f'<div class="msg-text">{h(content)}</div>'
                '<form class="msg-retry" hx-post="/chat/send" hx-target=".messages-list" hx-swap="beforeend">'
                '<input type="hidden" name="text" value="Retry — continue from where you left off.">'
                '<button type="submit" class="btn-sm">'
                f'{icon("arrow-repeat")} Retry</button></form>')
    elif role == "assistant":
        body = f'<div class="msg-text prose">{_render_markdown(content)}</div>'
    else:
        body = f'<div class="msg-text">{content}</div>'

    ts_html = f'<div class="msg-time">{_fmt_ts(ts)}</div>' if ts else ""
    return f'<div class="{cls}"><div class="msg-label">{label}</div>{body}{ts_html}</div>'


def _arg_lines(args) -> str:
    """Render tool args as stacked `key: value` lines."""
    if not args:
        return ""
    items = args.items() if isinstance(args, dict) else [("input", args)]
    lines = []
    for k, v in items:
        if v is None or v == "" or v == {}:
            continue
        lines.append(
            f'<div class="tc-line"><span class="tc-k">{h(str(k))}</span>: '
            f'{h(_truncate(str(v), 140))}</div>'
        )
    return "".join(lines)


def tool_call(name: str, status: str = "done", args=None, result: str = "",
              duration: float | None = None, uid: str | None = None,
              loading: bool = False) -> str:
    """Terse, log-like tool-call block.

    - margin-left: 18px (indented under the agent message)
    - --bg-elevated, 1px border, radius 4px, NO left border
    - monospace; tool name 10px accent-blue/600; status inline right
    - stacked `label: value` lines for args + result; duration inline
    - `uid` + non-loading → emits hx-swap-oob so a later tool_end replaces
      the matching loading card (one card per tool, via htmx OOB swap).
    """
    if loading or status == "running":
        stat = "running…"
    elif duration is not None:
        stat = f"done · {_fmt_duration(duration)}"
    else:
        stat = "done"

    args_html = _arg_lines(args)
    if result:
        res_line = (f'<div class="tc-line tc-res"><span class="tc-k">result</span>: '
                    f'{h(_truncate(str(result), 500))}</div>')
    else:
        res_line = ""

    body_html = f'<div class="tc-body">{args_html}{res_line}</div>' if (args_html or res_line) else ""

    # "tc-" prefix: uid is a raw run_id (often a UUID), which can start with a
    # digit -- an invalid bare CSS id selector. htmx's OOB swap looks elements
    # up by "#" + id, so an unprefixed digit-leading id throws inside htmx and
    # silently drops the swap, leaving a tool card stuck on "running..." in
    # the live view even though the run actually finished (a reload looks
    # fine regardless, since it re-renders from persisted events, not from
    # this OOB swap -- which is exactly the kind of live-vs-reload mismatch
    # this refactor targets elsewhere). Both the loading and done/artifact
    # cards for the same uid must use the same prefix to match.
    id_attr = f' id="tc-{h(uid)}"' if uid else ""
    # OOB replacement: a non-loading card with a uid swaps out the loading card
    oob_attr = ' hx-swap-oob="outerHTML"' if (uid and not loading) else ""
    cls = "tool-call" + (" tc-loading" if loading else "")

    head = (f'<div class="tc-head">'
            f'<span class="tc-name">{h(name)}</span>'
            f'<span class="tc-stat">{stat}</span>'
            f'</div>')
    return f'<div class="{cls}"{id_attr}{oob_attr}>{head}{body_html}</div>'


def _artifact_shell(inner_html: str) -> str:
    return f"<!doctype html><html><head><meta charset='utf-8'></head><body>{inner_html}</body></html>"


def artifact_card(kind: str, content: str, title: str = "", uid: str | None = None) -> str:
    """Sanitized inline artifact — sandboxed iframe, no allow-same-origin.

    Lets a skill/tool show a diagram or an HTML preview without inventing its
    own UI. The iframe sandbox permits script execution (so an HTML artifact
    can be interactive) but deliberately omits allow-same-origin, so the
    artifact gets an opaque origin — it can't read Cortex's cookies/session
    or call back into Cortex's own API. It's a preview surface, not a way
    around the vault/secret model.

    kind: "html" | "svg" | "markdown" | "mermaid". Mermaid renders as a
    fenced code block rather than a real diagram — running mermaid.js would
    mean pulling a CDN script into the sandbox, which isn't worth the added
    surface for a "minor UI artifact" preview.
    """
    if kind == "markdown":
        srcdoc = _artifact_shell(f'<div class="prose">{_render_markdown(content)}</div>')
    elif kind == "mermaid":
        srcdoc = _artifact_shell(f"<pre>{h(content)}</pre>")
    elif kind == "svg":
        srcdoc = _artifact_shell(content)
    else:
        srcdoc = content

    # SSE payloads get flattened (raw \n stripped) before going over the
    # wire — see chat_stream in web/__init__.py — which would otherwise mash
    # multi-line HTML/CSS/JS in srcdoc onto one line and break it (e.g. a JS
    # "//" comment swallowing the rest of the script). Encode newlines as the
    # &#10; entity instead of a literal \n so they survive that step; the
    # browser still treats them as newlines when it parses the attribute.
    srcdoc_attr = h(srcdoc).replace("\r\n", "\n").replace("\n", "&#10;")

    # Same "tc-" prefix as tool_call() -- must match so an artifact result
    # can OOB-replace the loading card tool_call() rendered for the same uid.
    id_attr = f' id="tc-{h(uid)}"' if uid else ""
    oob_attr = ' hx-swap-oob="outerHTML"' if uid else ""
    head = f'<div class="tc-head"><span class="tc-name">{h(title or "artifact")}</span></div>'
    return (f'<div class="artifact-card"{id_attr}{oob_attr}>{head}'
            f'<iframe class="artifact-frame" sandbox="allow-scripts" srcdoc="{srcdoc_attr}"></iframe>'
            f'</div>')


def _fmt_duration(seconds: float) -> str:
    if seconds < 60:
        return f"{seconds:.1f}s"
    m = int(seconds // 60)
    s = int(seconds % 60)
    return f"{m}m{s:02d}s"


def model_option(model_id: str, selected: bool) -> str:
    """Model <option> with capability badges (vision, context length).

    Used by both the chat picker (routes/chat/page.py) and the settings model
    picker (routes/settings.py) -- previously copy-pasted identically in
    both files, which meant a badge/label change had to be made twice.
    """
    from cortex.agent import get_model_capabilities
    caps = get_model_capabilities(model_id)
    label = h(model_id)
    badges = []
    if caps.get("vision"):
        badges.append("📷")
    ctx = caps.get("context_length")
    if ctx:
        if ctx >= 1_000_000:
            badges.append("1M")
        else:
            badges.append(f"{ctx // 1000}K")
    badge_str = f" {' '.join(badges)}" if badges else ""
    title = f"Vision: {caps.get('vision', False)} | Context: {ctx or '?'} | Thinking: {caps.get('supports_thinking', False)}"
    vision_attr = "1" if caps.get("vision") else "0"
    return (f'<option value="{h(model_id)}"{" selected" if selected else ""} title="{h(title)}" '
            f'data-vision="{vision_attr}">{label}{badge_str}</option>')


_KIND_ICON = {"image": "image", "pdf": "file-earmark-pdf", "text": "file-earmark-code", "other": "file-earmark"}


def attachment_chip(attachment_id: str, filename: str, kind: str) -> str:
    """Pending-attachment chip shown in the composer before send. Removable
    via hx-post to /chat/upload/remove, hx-swap="delete" on itself -- same
    pattern as the sidebar's session delete button."""
    aid = h(attachment_id)
    return f"""<span class="attach-chip" id="attach-chip-{aid}">
        {icon(_KIND_ICON.get(kind, "file-earmark"))}
        <span class="attach-chip-name">{h(filename)}</span>
        <button type="button" class="attach-chip-remove" title="Remove"
                hx-post="/chat/upload/remove" hx-vals='{{"id": "{aid}"}}'
                hx-target="#attach-chip-{aid}" hx-swap="delete">{icon('x')}</button>
    </span>"""


def empty(text: str = "Nothing here yet.", icon_name: str | None = None) -> str:
    """Empty state placeholder. `icon_name` is a Bootstrap Icon name (no emoji)."""
    icon_html = f'<div class="empty-icon">{icon(icon_name) if icon_name else ""}</div>' if icon_name else ""
    return f'<div class="empty">{icon_html}<p>{h(text)}</p></div>'