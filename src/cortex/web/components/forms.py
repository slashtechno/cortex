"""Generic form/control primitives (buttons, checkboxes, modals, bulk-action
bars) -- not chat- or artifact-specific, usable by any page."""

from .core import h, icon, _attrs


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


def empty(text: str = "Nothing here yet.", icon_name: str | None = None) -> str:
    """Empty state placeholder. `icon_name` is a Bootstrap Icon name (no emoji)."""
    icon_html = f'<div class="empty-icon">{icon(icon_name) if icon_name else ""}</div>' if icon_name else ""
    return f'<div class="empty">{icon_html}<p>{h(text)}</p></div>'
