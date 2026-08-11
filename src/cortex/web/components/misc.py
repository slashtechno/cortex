"""Small standalone renderers that don't fit forms.py or chat.py: relative
timestamps, the model picker's <option>, and composer attachment chips."""

from .core import h, icon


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
