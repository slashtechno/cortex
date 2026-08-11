"""Lowest-level primitives every other component module builds on: HTML
escaping, the icon-span helper, the brand mark, and small string utilities.
No imports from sibling component modules -- keeps this the base of the
dependency graph (forms.py/chat.py/misc.py all import from here, never the
other way)."""

from html import escape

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


def h(content: object) -> str:
    return escape(str(content))


def _truncate(s: str, n: int) -> str:
    s = s.strip()
    return s if len(s) <= n else s[:n] + "…"


def _attrs(attrs: dict) -> str:
    """Render a dict of extra HTML attributes -- lets callers pass hx-*,
    onclick, etc. without every component needing its own kwargs for each
    one. Keys with underscores become dashes (hx_target -> hx-target),
    matching how htmx attributes are usually typed."""
    return "".join(f' {k.replace("_", "-")}="{h(v)}"' for k, v in attrs.items() if v is not None)


# Bootstrap Icons — pure CSS font, no JS. Use as: icon("gear", "ic-sm")
_ICON_CACHE: dict[str, str] = {}


def icon(name: str, cls: str = "") -> str:
    """Return a Bootstrap Icons span. `cls` adds extra classes (e.g. 'ic-sm')."""
    key = (name, cls)
    if key not in _ICON_CACHE:
        _ICON_CACHE[key] = f'<i class="bi bi-{escape(name)}{(" " + cls) if cls else ""}"></i>'
    return _ICON_CACHE[key]
