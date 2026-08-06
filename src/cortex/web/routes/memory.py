"""Memory routes — facts and sessions management."""

import hashlib

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse

from cortex.memory import get_facts, list_sessions, delete_session, delete_fact
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.routes.deps import require_user


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.get("/memory")
    async def memory_page(request: Request, user: str = Depends(require_user)):
        """Render the /memory page showing facts and sessions.

        Displays all stored facts (with delete) and all sessions (with
        delete and navigation links). Sessions are limited to the most
        recent 50.
        """
        facts = get_facts(user)
        sessions = list_sessions(user)

        def _fact_id(f):
            return f.get('id') or hashlib.md5(f.get('fact', '').encode()).hexdigest()[:8]

        facts_rows = "".join(
            f"""<tr id="fact-{_fact_id(f)}">
                <td style='max-width:400px;word-break:break-word;font-size:13px'>{h(f.get('fact',''))}</td>
                <td style='color:var(--text-secondary);font-size:11px;white-space:nowrap'>{h(f.get('ts','')[:10])}</td>
                <td style='text-align:right'>
                    <form hx-post="/memory/delete-fact" hx-target="#fact-{_fact_id(f)}"
                          hx-swap="delete" style='display:inline'>
                        <input type="hidden" name="id" value="{h(_fact_id(f))}">
                        <button type="submit" class="btn-destroy btn-sm">Delete</button>
                    </form>
                </td>
            </tr>"""
            for f in facts
        ) or '<tr><td colspan="3" style="text-align:center;color:var(--text-secondary);padding:24px">No facts yet</td></tr>'

        sessions_rows = "".join(
            f"""<tr id="session-{s['id']}">
                <td style='color:var(--text-secondary);font-size:11px;white-space:nowrap'>{h(s.get('updated','')[:16])}</td>
                <td style='font-size:13px'>
                    <a href='/chat?session={s["id"]}'>{h(s.get('title','Session')[:60])}</a>
                    <span style='color:var(--text-secondary);font-size:11px;margin-left:8px'>{s.get('message_count',0)} msgs</span>
                </td>
                <td style='text-align:right'>
                    <form hx-post="/memory/delete-session" hx-target="#session-{s['id']}" hx-swap="delete"
                          hx-confirm="Delete session?" style='display:inline'>
                        <input type="hidden" name="session_id" value="{s['id']}">
                        <button type="submit" class="btn-destroy btn-sm">Delete</button>
                    </form>
                </td>
            </tr>"""
            for s in sessions[:50]
        ) or '<tr><td colspan="3" style="text-align:center;color:var(--text-secondary);padding:24px">No sessions yet</td></tr>'

        return HTMLResponse(layout("Memory", f"""
        <div class="page-header">
            <h1>Memory</h1>
            <p>Facts and sessions the agent has stored. For tools the agent has built for itself,
            see <a href="/skills">Skills</a>.</p>
        </div>
        <div class="page-content">
            <div class="page-section">
                <h2>Facts <span style='font-weight:400;color:var(--text-secondary);font-size:13px'>{len(facts)} total</span></h2>
                <div class="table-container">
                    <table>
                        <thead><tr><th>Fact</th><th>Learned</th><th style='width:80px'></th></tr></thead>
                        <tbody>{facts_rows}</tbody>
                    </table>
                </div>
            </div>
            <div class="page-section">
                <h2>Sessions <span style='font-weight:400;color:var(--text-secondary);font-size:13px'>{len(sessions)} total</span></h2>
                <div class="table-container">
                    <table>
                        <thead><tr><th>Updated</th><th>Title</th><th style='width:80px'></th></tr></thead>
                        <tbody>{sessions_rows}</tbody>
                    </table>
                </div>
            </div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))

    @r.post("/memory/delete-session")
    async def delete_sess(request: Request, user: str = Depends(require_user)):
        """Delete a session and its checkpoints."""
        form = await request.form()
        delete_session(user, form.get("session_id", ""))
        return HTMLResponse("")

    @r.post("/memory/delete-fact")
    async def delete_fact_route(request: Request, user: str = Depends(require_user)):
        """Delete a fact by its id."""
        form = await request.form()
        delete_fact(user, form.get("id", ""))
        return HTMLResponse("")

    return r


router = make_router()
