"""Memory routes — facts and sessions management."""

import hashlib

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse

from cortex.memory import get_facts, list_sessions, delete_session, delete_fact, rename_session
from cortex.web.templates import layout, h
from cortex.web.components import icon, btn, icon_btn, checkbox, bulk_bar
from cortex.web.routes.deps import require_user


def _fact_id(f: dict) -> str:
    return f.get('id') or hashlib.md5(f.get('fact', '').encode()).hexdigest()[:8]


def _fact_row(f: dict) -> str:
    fid = h(_fact_id(f))
    return f"""<tr id="fact-{fid}" class="hover-row">
        <td style='width:32px'>{checkbox('fact_ids', fid, cls='fact-select', onchange="updateBulkBar('fact')")}</td>
        <td style='max-width:400px;word-break:break-word;font-size:13px'>{h(f.get('fact',''))}</td>
        <td style='color:var(--text-secondary);font-size:11px;white-space:nowrap'>{h(f.get('ts','')[:10])}</td>
        <td style='text-align:right'>
            <form hx-post="/memory/delete-fact" hx-target="#fact-{fid}" hx-swap="delete" style='display:inline'>
                <input type="hidden" name="id" value="{fid}">
                {icon_btn('trash', 'Delete fact', type='submit', cls='row-action')}
            </form>
        </td>
    </tr>"""


def _facts_rows_html(user: str) -> str:
    facts = get_facts(user)
    return "".join(_fact_row(f) for f in facts) or (
        '<tr><td colspan="4" style="text-align:center;color:var(--text-secondary);padding:24px">'
        'No facts yet</td></tr>'
    )


def _session_row(s: dict) -> str:
    sid = h(s["id"])
    title = h(s.get("title", "Session")[:60])
    # Row actions (rename, delete) fade in on row hover -- a red-bordered
    # Delete button on every one of 50 rows, all always visible, is exactly
    # the kind of noise that reads as unpolished next to Notion/Linear's
    # row-hover-reveal pattern. Checkboxes stay always-visible (custom-
    # styled, not the bare browser default) since selection is this table's
    # primary affordance, not a secondary one worth hiding.
    return f"""<tr id="session-{sid}" class="hover-row">
        <td style='width:32px'>{checkbox('session_ids', sid, cls='session-select', onchange="updateBulkBar('session')")}</td>
        <td style='color:var(--text-secondary);font-size:11px;white-space:nowrap'>{h(s.get('updated','')[:16])}</td>
        <td style='font-size:13px'>
            <span class="mem-title-view" id="title-view-{sid}">
                <a href='/chat?session={sid}'>{title}</a>
                <span style='color:var(--text-secondary);font-size:11px;margin-left:8px'>{s.get('message_count',0)} msgs</span>
                {icon_btn('pencil', 'Rename', onclick=f"toggleRename('{sid}')", cls='row-action')}
            </span>
            <form class="mem-title-edit" id="title-edit-{sid}" style="display:none;gap:6px;align-items:center"
                  hx-post="/memory/rename-session" hx-target="#session-{sid}" hx-swap="outerHTML">
                <input type="hidden" name="session_id" value="{sid}">
                <input type="text" name="title" value="{title}" style="font-size:12px;padding:3px 6px">
                {btn('Save', type='submit', size='sm')}
                {btn('Cancel', onclick=f"toggleRename('{sid}')", size='sm')}
            </form>
        </td>
        <td style='text-align:right'>
            <form hx-post="/memory/delete-session" hx-target="#session-{sid}" hx-swap="delete"
                  hx-confirm="Delete session?" style='display:inline'>
                <input type="hidden" name="session_id" value="{sid}">
                {icon_btn('trash', 'Delete session', type='submit', cls='row-action')}
            </form>
        </td>
    </tr>"""


def _sessions_rows_html(user: str) -> str:
    sessions = list_sessions(user)
    return "".join(_session_row(s) for s in sessions[:50]) or (
        '<tr><td colspan="4" style="text-align:center;color:var(--text-secondary);padding:24px">'
        'No sessions yet</td></tr>'
    )


def _bulk_bar_html(prefix: str, delete_url: str, target_id: str, noun: str, oob: bool = False) -> str:
    """bulk_bar() plus the hx-swap-oob wrapper delete routes need to reset
    it after acting -- factored out so the initial render and the
    post-delete reset can't drift (see bulk_bar's docstring)."""
    inner = bulk_bar(
        bar_id=f"{prefix}-bulk-bar", count_id=f"{prefix}-selected-count",
        delete_url=delete_url, include_selector=f".{prefix}-select",
        target_id=target_id, confirm_text=f"Delete the selected {noun}?",
    )
    if not oob:
        return inner
    return inner.replace(f'id="{prefix}-bulk-bar"', f'id="{prefix}-bulk-bar" hx-swap-oob="outerHTML"', 1)


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.get("/memory")
    async def memory_page(request: Request, user: str = Depends(require_user)):
        """Render the /memory page showing facts and sessions.

        Both tables support rename (sessions only), delete, and
        multi-select + bulk delete. The bulk-action bar sits above each
        table, not below -- selecting rows near the top of a long table and
        then having to scroll past the whole thing to find the delete
        button was the exact problem with the below-table placement.
        Sessions are limited to the most recent 50.
        """
        facts = get_facts(user)
        sessions = list_sessions(user)

        return HTMLResponse(layout("Memory", f"""
        <div class="page-header">
            <h1>Memory</h1>
            <p>Facts and sessions the agent has stored. For tools the agent has built for itself,
            see <a href="/skills">Skills</a>.</p>
        </div>
        <div class="page-content">
            <div class="page-section">
                <h2>Facts <span style='font-weight:400;color:var(--text-secondary);font-size:13px'>{len(facts)} total</span></h2>
                {_bulk_bar_html('fact', '/memory/delete-facts-bulk', '#facts-tbody', 'facts')}
                <div class="table-container">
                    <table>
                        <thead><tr>
                            <th style='width:32px'>{checkbox('', '', id='fact-select-all', onchange="toggleAllRows('fact', this)")}</th>
                            <th>Fact</th><th>Learned</th><th style='width:80px'></th>
                        </tr></thead>
                        <tbody id="facts-tbody">{_facts_rows_html(user)}</tbody>
                    </table>
                </div>
            </div>
            <div class="page-section">
                <h2>Sessions <span style='font-weight:400;color:var(--text-secondary);font-size:13px'>{len(sessions)} total</span></h2>
                {_bulk_bar_html('session', '/memory/delete-sessions-bulk', '#sessions-tbody', 'sessions')}
                <div class="table-container">
                    <table>
                        <thead><tr>
                            <th style='width:32px'>{checkbox('', '', id='session-select-all', onchange="toggleAllRows('session', this)")}</th>
                            <th>Updated</th><th>Title</th><th style='width:80px'></th>
                        </tr></thead>
                        <tbody id="sessions-tbody">{_sessions_rows_html(user)}</tbody>
                    </table>
                </div>
            </div>
        </div>
        """, user=user))

    @r.post("/memory/delete-session")
    async def delete_sess(request: Request, user: str = Depends(require_user)):
        """Delete a session and its checkpoints."""
        form = await request.form()
        delete_session(user, form.get("session_id", ""))
        return HTMLResponse("")

    @r.post("/memory/delete-sessions-bulk")
    async def delete_sessions_bulk(request: Request, user: str = Depends(require_user)):
        """Delete every session checked in the sessions table at once --
        the single-row delete form only ever removed one at a time, which
        doesn't scale once a session list has dozens of entries."""
        form = await request.form()
        for session_id in form.getlist("session_ids"):
            delete_session(user, session_id)
        oob_bar = _bulk_bar_html('session', '/memory/delete-sessions-bulk', '#sessions-tbody', 'sessions', oob=True)
        return HTMLResponse(_sessions_rows_html(user) + oob_bar)

    @r.post("/memory/delete-facts-bulk")
    async def delete_facts_bulk(request: Request, user: str = Depends(require_user)):
        """Bulk-delete facts -- the counterpart to sessions' bulk delete.
        Facts had no purge path at all before this beyond one-at-a-time,
        which doesn't scale once the agent has remembered dozens of them."""
        form = await request.form()
        for fact_id in form.getlist("fact_ids"):
            delete_fact(user, fact_id)
        oob_bar = _bulk_bar_html('fact', '/memory/delete-facts-bulk', '#facts-tbody', 'facts', oob=True)
        return HTMLResponse(_facts_rows_html(user) + oob_bar)

    @r.post("/memory/rename-session")
    async def rename_session_route(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        session_id = form.get("session_id", "")
        new_title = form.get("title", "").strip()
        if session_id and new_title:
            rename_session(user, session_id, new_title)
        for s in list_sessions(user):
            if s["id"] == session_id:
                return HTMLResponse(_session_row(s))
        return HTMLResponse("")

    @r.post("/memory/delete-fact")
    async def delete_fact_route(request: Request, user: str = Depends(require_user)):
        """Delete a fact by its id."""
        form = await request.form()
        delete_fact(user, form.get("id", ""))
        return HTMLResponse("")

    return r


router = make_router()
