"""Schedule routes — task schedule management and background task ledger."""

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse, RedirectResponse

from cortex.scheduler import (add_task, remove_task, pause_task, resume_task, run_now, get_tasks)
from cortex.scheduler.ledger import get_ledger, get_active_tasks
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.components import icon, relative_time
from cortex.web.routes.deps import require_user


def _task_row(t: dict, current_id: str = "") -> str:
    """Render a single scheduled task as an HTML table row.

    Includes pause/resume, run-now, and delete controls.
    """
    tid = h(t.get('id', ''))
    disabled = t.get("disabled")
    status = "Paused" if disabled else "Active"
    cls = "badge badge-warning" if disabled else "badge badge-success"
    btns = (
        f'<form hx-post="/schedule/toggle" hx-target="#task-{tid}" hx-swap="outerHTML" style="display:inline">'
        f'<input type="hidden" name="id" value="{tid}">'
        f'<input type="hidden" name="action" value="{"resume" if disabled else "pause"}">'
        f'<button type="submit" class="btn btn-sm">{"Resume" if disabled else "Pause"}</button></form>'
        f'<form hx-post="/schedule/run-now" hx-target="#task-{tid}" hx-swap="outerHTML" style="display:inline">'
        f'<input type="hidden" name="id" value="{tid}">'
        f'<button type="submit" class="btn btn-sm">Run</button></form>'
        f'<form hx-delete="/schedule/{tid}" hx-target="#task-{tid}" hx-swap="delete" '
        f'hx-confirm="Remove?" style="display:inline">'
        f'<button type="submit" class="btn-destroy btn-sm">Delete</button></form>'
    )
    return (
        f'<tr id="task-{tid}">'
        f'<td style="max-width:300px">{h(t.get("prompt", "")[:80])}</td>'
        f'<td style="white-space:nowrap">{t.get("interval_minutes", 60)} min</td>'
        f'<td><span class="{cls}">{status}</span></td>'
        f'<td style="color:var(--text-secondary);font-size:11px">{h(t.get("last_run", "never"))[:16]}</td>'
        f'<td style="white-space:nowrap">{btns}</td>'
        f'</tr>'
    )


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.get("/schedule")
    async def schedule_page(request: Request, user: str = Depends(require_user)):
        """Render the /schedule page showing all scheduled tasks."""
        tasks = get_tasks()
        rows = "".join(_task_row(t) for t in tasks)

        return HTMLResponse(layout("Schedule", f"""
        <div class="page-header">
            <h1>Schedule</h1>
            <p>Tasks the agent runs automatically at set intervals.</p>
        </div>
        <div class="page-content">
            <div class="page-section">
                <div class="table-container">
                    <table>
                        <thead><tr><th>Prompt</th><th>Interval</th><th>Status</th><th>Last run</th><th></th></tr></thead>
                        <tbody>{rows or '<tr><td colspan="5" style="text-align:center;color:var(--text-secondary);padding:24px">No scheduled tasks yet. Add one below.</td></tr>'}</tbody>
                    </table>
                </div>
            </div>
            <div class="page-section">
                <h2>Add task</h2>
                <div class="card-box" style="max-width:500px">
                    <form hx-post="/schedule/add" hx-target="body" hx-swap="outerHTML">
                        <div class="form-control">
                            <label>Prompt</label>
                            <input type="text" name="prompt" placeholder="Check my todos" required>
                        </div>
                        <div class="form-control">
                            <label>Interval (minutes)</label>
                            <input type="number" name="interval_minutes" value="60" min="1" style="max-width:120px">
                        </div>
                        <button type="submit" class="btn btn-primary">Add task</button>
                    </form>
                </div>
            </div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))

    @r.post("/schedule/add")
    async def add(request: Request, user: str = Depends(require_user)):
        """Add a new scheduled task from the form."""
        form = await request.form()
        add_task({
            "prompt": form.get("prompt", ""),
            "interval_minutes": int(form.get("interval_minutes", 60)),
            "user": "default",
        })
        return RedirectResponse("/schedule", status_code=303)

    @r.delete("/schedule/{task_id}")
    async def delete(request: Request, task_id: str, user: str = Depends(require_user)):
        """Delete a scheduled task by id."""
        remove_task(task_id)
        return ""

    @r.post("/schedule/toggle")
    async def toggle(request: Request, user: str = Depends(require_user)):
        """Pause or resume a scheduled task."""
        form = await request.form()
        task_id = form.get("id", "")
        action = form.get("action", "")
        if action == "pause":
            pause_task(task_id)
        elif action == "resume":
            resume_task(task_id)
        # Re-render the row
        for t in get_tasks():
            if t.get("id") == task_id:
                return HTMLResponse(_task_row(t))
        return HTMLResponse("")

    @r.post("/schedule/run-now")
    async def run_now_route(request: Request, user: str = Depends(require_user)):
        """Force a scheduled task to run on the next tick."""
        form = await request.form()
        run_now(form.get("id", ""))
        return HTMLResponse("<span style='color:#3fb950;font-size:12px'>Queued to run</span>")

    @r.get("/tasks")
    async def tasks_page(request: Request, user: str = Depends(require_user)):
        """Background task ledger — autonomous work only, not interactive chat."""
        ledger = get_ledger()
        active = get_active_tasks()
        scheduled = get_tasks()

        task_rows = ""
        for t in [t for t in ledger if t.get("kind") != "chat"][:50]:
            status = t.get("status", "unknown")
            cls = {"queued": "badge badge-warning", "running": "badge badge-blue",
                   "succeeded": "badge badge-success",
                   "failed": "badge badge-danger"}.get(status, "badge badge-warning")
            kind = t.get("kind", "?")
            icon_map = {"background": icon('arrow-repeat'), "scheduled": icon('clock'),
                        "heartbeat": icon('heart-pulse')}
            ki = icon_map.get(kind, icon('list-task'))
            task_rows += f"""<tr>
                <td style="font-size:14px">{ki}</td>
                <td><span class="{cls}">{status}</span></td>
                <td style="max-width:300px">{h(t.get("prompt", t.get("source", ""))[:80])}</td>
                <td style="color:var(--text-secondary);font-size:11px">{h(t.get("session_id", "")[:8])}</td>
                <td style="color:var(--text-secondary);font-size:11px">{h(t.get("created", "")[:16])}</td>
                <td style="color:var(--text-secondary);font-size:11px">{h(t.get("summary", t.get("error", ""))[:100])}</td>
            </tr>"""

        sched_rows = ""
        for t in scheduled:
            disabled = t.get("disabled")
            status = "Paused" if disabled else "Active"
            cls = "badge badge-warning" if disabled else "badge badge-success"
            kind = t.get("kind", "every")
            sched_str = {"every": f"every {t.get('interval', t.get('interval_minutes', 60))}",
                         "at": f"at {t.get('at', '?')}",
                         "cron": f"cron {t.get('cron', '?')}"}.get(kind, kind)
            sched_rows += f"""<tr>
                <td><span class="{cls}">{status}</span></td>
                <td style="color:var(--text-secondary);font-size:11px">{kind}</td>
                <td style="color:var(--text-secondary);font-size:11px">{sched_str}</td>
                <td style="max-width:300px">{h(t.get("prompt", "")[:80])}</td>
            </tr>"""

        active_count = len(active)
        active_badge = f"<span class='badge badge-blue'>{active_count} active</span>" if active_count else ""

        return HTMLResponse(layout("Tasks", f"""
        <div class="page-header">
            <h1>Tasks {active_badge}</h1>
            <p>Background work the agent is doing or has done autonomously. Review the results.</p>
        </div>
        <div class="page-content">
            <div class="page-section">
                <h2>Background Tasks</h2>
                <div class="table-container">
                    <table>
                        <thead><tr><th></th><th>Status</th><th>Task</th><th>Session</th><th>Started</th><th>Result</th></tr></thead>
                        <tbody>{task_rows or '<tr><td colspan="6" style="text-align:center;color:var(--text-secondary);padding:24px">No background tasks yet.</td></tr>'}</tbody>
                    </table>
                </div>
            </div>
            <div class="page-section">
                <h2>Scheduled Jobs</h2>
                <div class="table-container">
                    <table>
                        <thead><tr><th>Status</th><th>Kind</th><th>Schedule</th><th>Prompt</th></tr></thead>
                        <tbody>{sched_rows or '<tr><td colspan="4" style="text-align:center;color:var(--text-secondary);padding:24px">No scheduled jobs.</td></tr>'}</tbody>
                    </table>
                </div>
            </div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))

    return r


router = make_router()
