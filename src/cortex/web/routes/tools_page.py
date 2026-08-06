"""Tools page route."""

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse

from cortex.tools import discover_async
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.components import icon
from cortex.web.routes.deps import require_user


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.get("/tools")
    async def tools_page(request: Request, user: str = Depends(require_user)):
        """Render the /tools page showing all available tools.

        Displays built-in tools, skill tools, and MCP tools in a single
        table with name, permission tier, description, and source badge.
        Tools are filtered by the current session's mode.
        """
        tools = await discover_async()

        rows = ""
        for t in tools:
            perm = t.get("permission", "ask")
            cls, label = {
                "basic": ("badge badge-blue", f"{icon('lock')} Basic"),
                "ask": ("badge badge-warning", f"{icon('globe')} Ask"),
                "dangerous": ("badge badge-danger", f"{icon('robot')} Dangerous"),
            }.get(perm, ("badge badge-warning", perm))
            source = t.get("_source", "custom")
            src_cls = {"builtin": "badge badge-success", "mcp": "badge badge-blue",
                       "skill": "badge badge-warning"}.get(source, "")
            rows += f"""<tr>
                <td><code style="font-size:12px">{h(t['name'])}</code></td>
                <td><span class="{cls}">{label}</span></td>
                <td style="color:var(--text-secondary);font-size:12px">{h(t.get('description', '')[:80])}</td>
                <td><span class="{src_cls}">{h(source)}</span></td>
            </tr>"""

        return HTMLResponse(layout("Tools", f"""
        <div class="page-header">
            <h1>Tools</h1>
            <p>Tools available to the agent. {icon('lock')} Chat tools work in all modes.
            {icon('robot')} Cowork tools require Cowork mode.</p>
        </div>
        <div class="page-content">
            <div class="table-container">
                <table>
                    <thead><tr><th>Name</th><th>Mode</th><th>Description</th><th>Source</th></tr></thead>
                    <tbody>{rows or '<tr><td colspan="4" style="text-align:center;color:var(--text-secondary);padding:32px">No tools available</td></tr>'}</tbody>
                </table>
            </div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))

    return r


router = make_router()
