"""Chat-transcript renderers: messages, tool-call cards, inline artifacts."""

from .core import h, icon, _truncate
from .markdown import render_markdown


def _fmt_ts(ts: str | None) -> str:
    """Best-effort short timestamp 'HH:MM' from an ISO string."""
    if not ts:
        return ""
    s = ts
    # ISO 8601 → take the time portion
    if "T" in s:
        s = s.split("T")[1]
    return s[:5] if len(s) >= 5 else s


def message(content: str, role: str = "user", ts: str | None = None,
            resumable: bool = False) -> str:
    """Chat message — left-border + label, no card background.

    role: "user" | "assistant" | "tool" | "error"
    ts:   optional ISO timestamp; rendered as 10px 'HH:MM' below the text.
    resumable: only meaningful for role="error" -- see the branch below.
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

    if role == "error" and resumable:
        # A crashed-mid-turn run (runstate.reconcile_orphaned_runs) may still
        # have real, resumable LangGraph checkpoint state -- unlike the
        # "Retry" case below (a cleanly-terminal turn where a checkpoint
        # continue would be a no-op), so this posts `continue=1` instead of
        # a synthetic new message. See agent/streaming.py's `continue_run`
        # docstring for the at-least-once re-execution caveat (also spelled
        # out in `content` itself, set by reconcile_orphaned_runs).
        body = (f'<div class="msg-text">{h(content)}</div>'
                '<form class="msg-retry" hx-post="/chat/send" hx-target=".messages-list" hx-swap="beforeend"'
                ' onsubmit="this.querySelector(\'button\').disabled=true;'
                ' this.querySelector(\'button\').textContent=\'Resuming…\'">'
                '<input type="hidden" name="continue" value="1">'
                '<button type="submit" class="btn-sm">'
                f'{icon("arrow-repeat")} Resume</button></form>')
    elif role == "error":
        # A retry re-nudges the agent (same silent-continue mechanism as
        # approval resume, see chat/partials._resume_nudge_html) rather than
        # making the user retype whatever they originally asked -- an
        # interruption (server restart, dropped connection) isn't something
        # they should have to remember and re-explain.
        # One-shot: server-side, chat_send now closes the check-then-claim
        # race (see its comment) so a double-click can no longer spawn two
        # concurrent runs -- but the button itself stayed clickable forever
        # (hx-swap="beforeend" only appends the new turn; nothing ever
        # touched the old button), so every extra click still queued another
        # "Retry — continue..." steer nudge and another duplicate "YOU:"
        # bubble. Disable it in the same tick as the click, before htmx even
        # issues the request, so a second click has nothing to act on.
        body = (f'<div class="msg-text">{h(content)}</div>'
                '<form class="msg-retry" hx-post="/chat/send" hx-target=".messages-list" hx-swap="beforeend"'
                ' onsubmit="this.querySelector(\'button\').disabled=true;'
                ' this.querySelector(\'button\').textContent=\'Retrying…\'">'
                '<input type="hidden" name="text" value="Retry — continue from where you left off.">'
                '<button type="submit" class="btn-sm">'
                f'{icon("arrow-repeat")} Retry</button></form>')
    elif role == "assistant":
        body = f'<div class="msg-text prose">{render_markdown(content)}</div>'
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


def _fmt_duration(seconds: float) -> str:
    if seconds < 60:
        return f"{seconds:.1f}s"
    m = int(seconds // 60)
    s = int(seconds % 60)
    return f"{m}m{s:02d}s"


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
        srcdoc = _artifact_shell(f'<div class="prose">{render_markdown(content)}</div>')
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
