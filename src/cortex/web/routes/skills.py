"""Skills routes — approve, reject, deactivate, configure skills."""

import difflib

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse

from cortex.skills.registry import (list_active, list_pending, list_rejected,
                                   get_pending, approve_skill, reject_skill,
                                   deactivate_skill, write_config, read_skill_files,
                                   delete_pending)
from cortex.web.templates import layout, h
from cortex.web.components import icon, relative_time, btn
from cortex.web.routes.deps import require_user
from cortex import kernel_client
from cortex.vault import exists as secret_exists


def _diff(old: str, new: str) -> str:
    lines = list(difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm=""))
    if not lines:
        return "<div style='color:var(--text-secondary);font-size:12px'>(no textual change)</div>"
    out = []
    for ln in lines:
        if ln.startswith("+++") or ln.startswith("---"):
            continue
        color = "var(--text-secondary)"
        if ln.startswith("+"):
            color = "#3fb950"
        elif ln.startswith("-"):
            color = "var(--danger)"
        out.append(f'<span style="color:{color}">{h(ln)}</span>')
    return f'<pre style="font-size:12px;line-height:1.5;overflow-x:auto;background:var(--bg-primary);padding:12px;border-radius:6px;border:1px solid var(--border)">{"\n".join(out)}</pre>'


def _source_block(label: str, body: str) -> str:
    return (f'<div style="margin-top:8px">'
            f'<div style="font-size:11px;color:var(--text-secondary);margin-bottom:4px">{label}</div>'
            f'<pre style="font-size:12px;line-height:1.5;overflow-x:auto;background:var(--bg-primary);padding:12px;border-radius:6px;border:1px solid var(--border)">{h(body)}</pre>'
            f'</div>')


def _proposal_files_html(p: dict) -> str:
    """Render a proposal's files as diffs (for revisions) or plain source (new)."""
    blocks = []
    if p.get("has_code"):
        code = p.get("active_code") if p.get("diff_against") else ""
        body = _diff(code, p["code"]) if p.get("diff_against") else _source_block("skill.py", p["code"])
        blocks.append(f'<div style="margin-top:8px"><div style="font-size:11px;color:var(--text-secondary);margin-bottom:4px">skill.py</div>{body}</div>')
    if p.get("has_prompt"):
        prompt = p.get("active_prompt") if p.get("diff_against") else ""
        body = _diff(prompt, p["prompt"]) if p.get("diff_against") else _source_block("SKILL.md", p["prompt"])
        blocks.append(body)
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
            files_html += f"""<details style="display:inline;margin-left:8px"><summary style="cursor:pointer;font-size:12px;display:inline">{fname}</summary>
                <pre style="font-size:11px;overflow-x:auto;max-width:480px;background:var(--bg-primary);padding:8px;border-radius:6px;border:1px solid var(--border)">{h(files_content.get(fname, ''))}</pre>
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


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.get("/skills")
    async def skills_page(request: Request, user: str = Depends(require_user)):
        pending_html = ""
        for stub in list_pending():
            p = get_pending(stub["id"])
            if p is None:
                continue
            tools_meta = p.get("tools_meta", [])
            badges = "".join(
                f'<span class="badge" style="margin-left:4px">{h(t["name"])} · '
                f'{"safe" if t.get("safe", True) else "needs approval"}</span>'
                for t in tools_meta
            )
            pending_html += f"""<div class="card-box" style="max-width:100%;margin:0 0 16px" id="pending-{h(p['id'])}">
                <div style="display:flex;justify-content:space-between;align-items:start;gap:12px">
                    <div>
                        <code style="font-size:13px;font-weight:600">{h(p['name'])}</code>
                        {' <span class="badge badge-blue">revision</span>' if p.get('diff_against') else ' <span class="badge badge-success">new</span>'}
                        {badges}
                        <div style="color:var(--text-secondary);font-size:12px;margin-top:4px">{h(p['summary'])}</div>
                        {_requires_html(p.get('requires', {}), p.get('undeclared_secrets', []))}
                    </div>
                </div>
                {_proposal_files_html(p)}
                <div style="display:flex;gap:8px;margin-top:12px">
                    <form hx-post="/skills/approve" hx-target="#pending-{h(p['id'])}"
                          hx-swap="outerHTML" style="display:inline">
                        <input type="hidden" name="id" value="{h(p['id'])}">
                        {btn('Approve', variant='primary', type='submit')}
                    </form>
                    <form hx-post="/skills/reject" hx-target="#pending-{h(p['id'])}"
                          hx-swap="outerHTML" style="display:inline;display:flex;gap:6px">
                        <input type="hidden" name="id" value="{h(p['id'])}">
                        <input type="text" name="reason" placeholder="Reason (optional)"
                               style="font-size:12px;padding:4px 8px">
                        {btn('Reject', variant='danger', type='submit', size='sm')}
                    </form>
                    <form hx-post="/skills/delete-pending" hx-target="#pending-{h(p['id'])}"
                          hx-swap="outerHTML" hx-confirm="Delete this proposal? Unlike Reject, it won't be kept in Rejected history."
                          style="display:inline">
                        <input type="hidden" name="id" value="{h(p['id'])}">
                        {btn('Delete', type='submit', size='sm', title="Remove without recording a reason (e.g. a stale duplicate)")}
                    </form>
                </div>
            </div>"""
        if not pending_html:
            pending_html = "<div style='color:var(--text-secondary);font-size:13px;padding:12px 0'>No proposals awaiting review.</div>"

        active_rows = "".join([await _active_row(s) for s in list_active()])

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
                        <tbody>{active_rows or '<tr><td colspan="7" style="text-align:center;color:var(--text-secondary);padding:24px">No active skills — ask Cortex to build one.</td></tr>'}</tbody>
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
        return HTMLResponse("<div class='flash flash-success'>Approved — live next turn.</div>")

    @r.post("/skills/reject")
    async def reject(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        try:
            await reject_skill(form.get("id", ""), reason=form.get("reason", ""), approver=user)
        except ValueError as e:
            return HTMLResponse(f"<div class='flash flash-error'>{h(str(e))}</div>")
        return HTMLResponse("<div class='flash'>Rejected.</div>")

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
