"""Skills routes — approve, reject, deactivate, configure skills."""

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse

from cortex.skills.registry import (list_active, list_pending, list_rejected,
                                   get_pending, approve_skill, reject_skill,
                                   deactivate_skill, write_config, read_skill_files,
                                   delete_pending, edit_pending)
from cortex.web.templates import layout, h
from cortex.web.components import icon, relative_time, btn
from cortex.web.routes.deps import require_user
from cortex import kernel_client
from cortex.vault import exists as secret_exists


# Monaco (vendored at static/vendor/monaco-editor, see app.js's mountMonaco)
# is the one place this page renders *and* edits skill.py/SKILL.md source,
# instead of a hand-rolled Pygments-highlighted <pre> for viewing plus a
# separate plain <textarea> for editing -- one component, both jobs, and it
# gets diffing (its own diff editor) for free instead of a hand-rolled
# differ. A <textarea> is still the actual DOM node Monaco mounts onto and
# the actual form field a submit sends -- Monaco is a visual/editing layer
# that keeps that textarea's value in sync (readonly views just leave it
# alone), so the page still works with JS disabled or before the ~5MB bundle
# has loaded, just as a plain textarea.
def _monaco_box(mount_id: str, lang: str, code: str, *, modified: str | None = None,
                 readonly: bool = True, lazy: bool = True, name: str | None = None,
                 height: int = 280) -> str:
    name_attr = f' name="{h(name)}"' if name else ""
    ta_style = f"width:100%;height:{height}px;font-family:var(--mono);font-size:12px;resize:vertical"
    ta = f'<textarea id="{h(mount_id)}-src" class="monaco-src"{name_attr} style="{ta_style}">{h(code)}</textarea>'
    mod_ta = (f'<textarea id="{h(mount_id)}-mod" class="monaco-modified" style="display:none">{h(modified)}</textarea>'
              if modified is not None else "")
    return (f'<div class="monaco-mount" id="{h(mount_id)}" data-lang="{h(lang)}" '
            f'data-readonly="{"true" if readonly else "false"}"{"" if lazy else " data-eager"} '
            f'style="margin-top:6px">{ta}{mod_ta}</div>')


def _file_block(label: str, body_html: str, group: str, open_default: bool) -> str:
    """One file as an accordion entry: `name=group` makes sibling <details>
    mutually exclusive (native HTML, no JS) -- opening SKILL.md closes
    skill.py and vice versa, at most one file's Monaco instance mounted (and
    its bundle fetched) at a time."""
    return (f'<details name="{h(group)}"{" open" if open_default else ""} style="margin-top:10px">'
            f'<summary style="cursor:pointer;font-size:11px;color:var(--text-secondary)">{h(label)}</summary>'
            f'<div style="margin-top:6px">{body_html}</div>'
            f'</details>')


def _proposal_files_html(p: dict) -> str:
    """Render a proposal's files as diffs (for revisions) or plain source (new),
    as an accordion group scoped to this proposal's id. skill.py opens by
    default (the security-relevant half of the review); SKILL.md starts
    collapsed. Each panel is `lazy` (Monaco isn't fetched/mounted until its
    <details> is actually opened) -- except whichever one starts open: a
    browser only fires 'toggle' on a state *change*, never for `open` already
    present at initial render, so that one is mounted eagerly instead or it'd
    never get a toggle event to lazy-mount on and would sit there as a
    plain, unhighlighted <textarea> forever."""
    group = f"pending-{p['id']}"
    code_open = True
    prompt_open = not p.get("has_code")
    blocks = []
    if p.get("has_code"):
        body = _monaco_box(f"{group}-code", "python", p.get("active_code", "") if p.get("diff_against") else p["code"],
                            modified=p["code"] if p.get("diff_against") else None, lazy=not code_open)
        blocks.append(_file_block("skill.py", body, group, open_default=code_open))
    if p.get("has_prompt"):
        body = _monaco_box(f"{group}-prompt", "markdown", p.get("active_prompt", "") if p.get("diff_against") else p["prompt"],
                            modified=p["prompt"] if p.get("diff_against") else None, lazy=not prompt_open)
        blocks.append(_file_block("SKILL.md", body, group, open_default=prompt_open))
    return "".join(blocks)


def _requires_html(requires: dict, undeclared: list[str]) -> str:
    secrets = ", ".join(requires.get("secrets", [])) or "(none declared)"
    config = ", ".join(c["name"] for c in requires.get("config", [])) or "(none declared)"
    warning = ""
    if undeclared:
        warning = (f"""<div class="flash flash-error" style="margin:10px 0">
            {icon('exclamation-triangle')} Code calls _get_secret() for
            <b>{h(', '.join(undeclared))}</b> — not in REQUIRES. Review carefully.
        </div>""")
    return (f'<div style="color:var(--text-secondary);font-size:11px;margin-top:4px">'
            f'secrets: {h(secrets)} · config: {h(config)}</div>{warning}')


async def _active_row(s: dict) -> str:
    requires = s.get("requires", {})
    secret_names = requires.get("secrets", [])
    kind = " + ".join(f for f in ("skill.py", "SKILL.md") if f in s.get("files", {})) or "—"
    status = ('<span class="badge badge-danger" title="integrity check failed">integrity error</span>'
              if s.get("has_warning") else '<span class="badge badge-success">loaded</span>')

    # Declared secrets used to be shown only as a bare comma-joined list here
    # (no set/unset status, no way to act on it) -- the only place to actually
    # add one was a generic name/value form on Settings' vault page, reached
    # only via an ephemeral chat banner when the agent happened to ask. This
    # collapsible mirrors the config block below it: each declared secret
    # gets a status badge and, if missing, an inline form right where the
    # skill that needs it lives.
    secrets_html = "—"
    if secret_names:
        set_state = {name: await secret_exists(name) for name in secret_names}
        rows_html = ""
        for name in secret_names:
            is_set = set_state[name]
            badge = ('<span class="badge badge-success" style="font-size:10px">set</span>' if is_set
                     else '<span class="badge badge-danger" style="font-size:10px">missing</span>')
            form_html = "" if is_set else f"""<form hx-post="/skills/set-secret" hx-target="#active-skill-{h(s['name'])}"
                      hx-swap="outerHTML" style="display:flex;gap:6px;align-items:center;margin-top:4px">
                    <input type="hidden" name="skill_name" value="{h(s['name'])}">
                    <input type="hidden" name="name" value="{h(name)}">
                    <input type="password" name="value" placeholder="value" autocomplete="off"
                           style="font-size:11px;padding:3px 6px;flex:1">
                    {btn('Set', type='submit', size='sm')}
                </form>"""
            rows_html += f"""<div style="margin-top:6px">
                <label style="font-size:11px;color:var(--text-secondary)">{h(name)} {badge}</label>
                {form_html}
            </div>"""
        secrets_html = f'<details style="margin-top:6px"><summary style="cursor:pointer;font-size:11px;color:var(--text-secondary)">secrets ({len(secret_names)})</summary>{rows_html}</details>'

    config_html = ""
    config_schema = requires.get("config", [])
    if config_schema:
        config_values = s.get("config_values", {})
        rows_html = ""
        for c in config_schema:
            val = config_values.get(c["name"], c.get("default", ""))
            rows_html += f"""<div style="display:flex;gap:6px;align-items:center;margin-top:4px">
                <form hx-post="/skills/configure" hx-target="#active-skill-{h(s['name'])}"
                      hx-swap="outerHTML" style="display:flex;gap:6px;align-items:center">
                    <input type="hidden" name="name" value="{h(s['name'])}">
                    <input type="hidden" name="key" value="{h(c['name'])}">
                    <label style="font-size:11px;color:var(--text-secondary);min-width:110px">{h(c['name'])}</label>
                    <input type="text" name="value" value="{h(val)}"
                           placeholder="{h(c.get('description', ''))}"
                           style="font-size:11px;padding:3px 6px;flex:1">
                    {btn('Set', type='submit', size='sm')}
                </form>
            </div>"""
        config_html = f'<details style="margin-top:6px"><summary style="cursor:pointer;font-size:11px;color:var(--text-secondary)">config ({len(config_schema)})</summary>{rows_html}</details>'

    files_html = ""
    files_content = read_skill_files(s["name"]) or {}
    for fname in ("skill.py", "SKILL.md"):
        if fname in s.get("files", {}):
            lang = "python" if fname == "skill.py" else "markdown"
            mount_id = f"active-{h(s['name'])}-{lang}"
            files_html += f"""<details style="margin-left:8px;margin-top:4px"><summary style="cursor:pointer;font-size:12px">{fname}</summary>
                {_monaco_box(mount_id, lang, files_content.get(fname, ''), height=200)}
            </details>"""

    return f"""<tr id="active-skill-{h(s['name'])}">
        <td><code style="font-size:12px">{h(s['name'])}</code></td>
        <td>v{s.get('version', 1)}</td>
        <td style="font-size:11px;color:var(--text-secondary)">{h(kind)}</td>
        <td style="font-size:12px;color:var(--text-secondary)">{secrets_html}{config_html}</td>
        <td>{status}</td>
        <td style="font-size:12px;color:var(--text-secondary)">{h(relative_time(s.get('approved_at')))}</td>
        <td style="white-space:nowrap">
            {files_html}
            <form hx-post="/skills/deactivate" hx-target="#active-skill-{h(s['name'])}" hx-swap="delete"
                  hx-confirm="Deactivate {h(s['name'])}? The agent can propose it again."
                  style="display:inline;margin-left:8px">
                <input type="hidden" name="name" value="{h(s['name'])}">
                {btn('Deactivate', variant='danger', type='submit', size='sm')}
            </form>
        </td>
    </tr>"""


async def _active_rows_html() -> str:
    rows = "".join([await _active_row(s) for s in list_active()])
    return rows or ('<tr><td colspan="7" style="text-align:center;color:var(--text-secondary);'
                     'padding:24px">No active skills — ask Cortex to build one.</td></tr>')


def _pending_card_html(p: dict) -> str:
    """The normal (non-editing) view of one pending proposal. Also used to
    re-render the card after a save/cancel from edit mode -- both routes
    just call get_pending() again and hand the fresh dict back here, so the
    view is always derived from the same on-disk state edit_pending() wrote,
    never from what the edit form happened to hold client-side."""
    tools_meta = p.get("tools_meta", [])
    badges = "".join(
        f'<span class="badge" style="margin-left:4px">{h(t["name"])} · '
        f'{"safe" if t.get("safe", True) else "needs approval"}</span>'
        for t in tools_meta
    )
    return f"""<div class="card-box" style="max-width:100%;margin:0 0 16px" id="pending-{h(p['id'])}">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
            <code style="font-size:13px;font-weight:600">{h(p['name'])}</code>
            {' <span class="badge badge-blue">revision</span>' if p.get('diff_against') else ' <span class="badge badge-success">new</span>'}
            {badges}
        </div>
        <div style="color:var(--text-secondary);font-size:12px;margin-top:8px">{h(p['summary'])}</div>
        {_requires_html(p.get('requires', {}), p.get('undeclared_secrets', []))}
        <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
            {_proposal_files_html(p)}
        </div>
        <div style="display:flex;align-items:center;gap:8px;margin-top:14px">
            <form hx-post="/skills/approve" hx-target="#pending-{h(p['id'])}"
                  hx-swap="outerHTML" style="display:inline">
                <input type="hidden" name="id" value="{h(p['id'])}">
                {btn('Approve', variant='primary', type='submit')}
            </form>
            <div style="display:flex;align-items:center;gap:8px;margin-left:auto">
                {btn('Edit', type='button', size='sm', **{
                    'hx-get': f'/skills/edit-pending?id={p["id"]}',
                    'hx-target': f'#pending-{h(p["id"])}', 'hx-swap': 'outerHTML',
                })}
                <form hx-post="/skills/reject" hx-target="#pending-{h(p['id'])}"
                      hx-swap="outerHTML" style="display:flex;gap:6px;align-items:center">
                    <input type="hidden" name="id" value="{h(p['id'])}">
                    <input type="text" name="reason" placeholder="Reason (optional)"
                           style="font-size:12px;padding:4px 8px;width:160px">
                    {btn('Reject', variant='danger', type='submit', size='sm')}
                </form>
                <form hx-post="/skills/delete-pending" hx-target="#pending-{h(p['id'])}"
                      hx-swap="outerHTML" hx-confirm="Delete this proposal? Unlike Reject, it won't be kept in Rejected history."
                      style="display:inline">
                    <input type="hidden" name="id" value="{h(p['id'])}">
                    {btn('Delete', type='submit', size='sm', title="Remove without recording a reason (e.g. a stale duplicate)")}
                </form>
            </div>
        </div>
    </div>"""


def _pending_edit_form_html(p: dict, error: str = "") -> str:
    """Editable view of one pending proposal -- see edit_pending()'s
    docstring for why only pending/ (never active/) is editable this way.
    Monaco instances here mount immediately (data-eager, not behind a lazy
    <details>) since the whole point of this view is to edit them."""
    error_html = f'<div class="flash flash-error" style="margin-bottom:10px">{h(error)}</div>' if error else ""
    fields = []
    if p.get("has_code") or not p.get("has_prompt"):
        fields.append(f"""<div style="margin-top:10px">
            <div style="font-size:11px;color:var(--text-secondary);margin-bottom:4px">skill.py</div>
            {_monaco_box(f"edit-{p['id']}-code", "python", p.get("code", ""), readonly=False, lazy=False, name="code", height=320)}
        </div>""")
    if p.get("has_prompt") or not p.get("has_code"):
        fields.append(f"""<div style="margin-top:10px">
            <div style="font-size:11px;color:var(--text-secondary);margin-bottom:4px">SKILL.md</div>
            {_monaco_box(f"edit-{p['id']}-prompt", "markdown", p.get("prompt", ""), readonly=False, lazy=False, name="prompt", height=320)}
        </div>""")
    return f"""<div class="card-box" style="max-width:100%;margin:0 0 16px" id="pending-{h(p['id'])}">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
            <code style="font-size:13px;font-weight:600">{h(p['name'])}</code>
            <span class="badge" style="margin-left:4px">editing</span>
        </div>
        {error_html}
        <form hx-post="/skills/edit-pending" hx-target="#pending-{h(p['id'])}" hx-swap="outerHTML">
            <input type="hidden" name="id" value="{h(p['id'])}">
            {"".join(fields)}
            <div style="display:flex;gap:8px;margin-top:14px">
                {btn('Save', variant='primary', type='submit')}
                {btn('Cancel', type='button', size='', **{
                    'hx-get': f'/skills/pending-card?id={p["id"]}',
                    'hx-target': f'#pending-{h(p["id"])}', 'hx-swap': 'outerHTML',
                })}
            </div>
        </form>
    </div>"""


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.get("/skills")
    async def skills_page(request: Request, user: str = Depends(require_user)):
        pending_html = "".join(
            _pending_card_html(p)
            for p in (get_pending(stub["id"]) for stub in list_pending())
            if p is not None
        )
        if not pending_html:
            pending_html = "<div style='color:var(--text-secondary);font-size:13px;padding:12px 0'>No proposals awaiting review.</div>"

        active_rows = await _active_rows_html()

        rejected_html = ""
        for r in list_rejected()[:20]:
            reason = r.get("reason") or "(no reason given)"
            rejected_html += f"""<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:12px">
                <code>{h(r['name'])}</code> — <span style="color:var(--text-secondary)">{h(reason)}</span>
            </div>"""
        if not rejected_html:
            rejected_html = "<div style='color:var(--text-secondary);font-size:13px'>No rejected proposals.</div>"

        return HTMLResponse(layout("Skills", f"""
        <div class="page-header">
            <h1>Skills</h1>
            <p>Everything Cortex grows for itself. Every proposal needs your approval before it runs
            or enters the system prompt. Approved files are hash-pinned; the agent can't edit them
            in place, only propose a new version.</p>
        </div>
        <div class="page-content">
            <div class="page-section">
                <h2>Pending review</h2>
                {pending_html}
            </div>
            <div class="page-section">
                <h2>Active</h2>
                <div class="table-container">
                    <table>
                        <thead><tr><th>Name</th><th>Ver</th><th>Kind</th><th>Secrets / config</th><th>Status</th><th>Approved</th><th></th></tr></thead>
                        <tbody id="active-skills-body">{active_rows}</tbody>
                    </table>
                </div>
            </div>
            <div class="page-section">
                <h2>Rejected</h2>
                {rejected_html}
            </div>
        </div>
        """, user=user))

    @r.post("/skills/approve")
    async def approve(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        try:
            await approve_skill(form.get("id", ""), approver=user)
        except ValueError as e:
            return HTMLResponse(f"<div class='flash flash-error'>{h(str(e))}</div>")
        active_rows = await _active_rows_html()
        return HTMLResponse(
            "<div class='flash flash-success'>Approved — live next turn.</div>"
            f'<tbody id="active-skills-body" hx-swap-oob="outerHTML">{active_rows}</tbody>'
        )

    @r.post("/skills/reject")
    async def reject(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        try:
            await reject_skill(form.get("id", ""), reason=form.get("reason", ""), approver=user)
        except ValueError as e:
            return HTMLResponse(f"<div class='flash flash-error'>{h(str(e))}</div>")
        return HTMLResponse("<div class='flash'>Rejected.</div>")

    @r.get("/skills/pending-card")
    async def pending_card(request: Request, user: str = Depends(require_user)):
        """Re-render one pending card in its normal (non-editing) view --
        used by the edit form's Cancel button."""
        p = get_pending(request.query_params.get("id", ""))
        if p is None:
            return HTMLResponse("")
        return HTMLResponse(_pending_card_html(p))

    @r.get("/skills/edit-pending")
    async def edit_pending_form(request: Request, user: str = Depends(require_user)):
        p = get_pending(request.query_params.get("id", ""))
        if p is None:
            return HTMLResponse("")
        return HTMLResponse(_pending_edit_form_html(p))

    @r.post("/skills/edit-pending")
    async def edit_pending_route(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        proposal_id = form.get("id", "")
        try:
            edit_pending(proposal_id, prompt=form.get("prompt", ""), code=form.get("code", ""))
        except ValueError as e:
            p = get_pending(proposal_id)
            if p is None:
                return HTMLResponse(f"<div class='flash flash-error'>{h(str(e))}</div>")
            # Re-show the edit form with what was actually typed (not the
            # last-saved disk state) so a validation error doesn't discard
            # the edit -- rebuild from the submitted form values, not
            # get_pending()'s (unchanged) on-disk copy.
            p = {**p, "code": form.get("code", ""), "prompt": form.get("prompt", ""),
                 "has_code": bool(form.get("code", "").strip()), "has_prompt": bool(form.get("prompt", "").strip())}
            return HTMLResponse(_pending_edit_form_html(p, error=str(e)))
        p = get_pending(proposal_id)
        if p is None:
            return HTMLResponse("")
        return HTMLResponse(_pending_card_html(p))

    @r.post("/skills/delete-pending")
    async def delete_pending_route(request: Request, user: str = Depends(require_user)):
        """Remove a pending proposal outright -- no reason recorded, not kept
        in Rejected (see delete_pending's docstring for why that's the point:
        a stale duplicate or a proposal the agent superseded doesn't deserve
        the same audit trail as an actual reviewed-and-declined one)."""
        form = await request.form()
        delete_pending(form.get("id", ""))
        return HTMLResponse("")

    @r.post("/skills/deactivate")
    async def deactivate(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        await deactivate_skill(form.get("name", ""))
        return HTMLResponse("")

    @r.post("/skills/configure")
    async def configure(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        try:
            write_config(form.get("name", ""), form.get("key", ""), form.get("value", ""))
        except ValueError as e:
            return HTMLResponse(f"<div class='flash flash-error'>{h(str(e))}</div>")
        for s in list_active():
            if s["name"] == form.get("name"):
                return HTMLResponse(await _active_row(s))
        return HTMLResponse("")

    @r.post("/skills/set-secret")
    async def set_secret(request: Request, user: str = Depends(require_user)):
        """Set a secret declared by a skill, inline from the Skills page --
        the vault write itself is identical to Settings' generic vault form,
        just reached from where the requirement actually shows up instead of
        only via an ephemeral chat banner."""
        form = await request.form()
        skill_name = form.get("skill_name", "")
        name = form.get("name", "")
        value = form.get("value", "")
        if name and value:
            await kernel_client.vault_set(name, value)
        for s in list_active():
            if s["name"] == skill_name:
                return HTMLResponse(await _active_row(s))
        return HTMLResponse("")

    return r


router = make_router()
