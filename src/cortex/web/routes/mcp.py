"""MCP server routes — add and remove MCP server configurations."""

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse

from cortex.mcp.registry import (discover_servers, register_server,
                               remove_server, get_server_config)
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.routes.deps import require_user


def _render_row(name: str, cfg: dict) -> str:
    """Render a single MCP server as an HTML table row.

    Includes enable/disable toggle and remove button.
    """
    enabled = cfg.get("enabled", True)
    status = "Disabled" if not enabled else "Connected"
    cls = "badge badge-warning" if not enabled else "badge badge-success"
    tools_cell = "—" if not enabled else f"<span class='badge badge-success'>Connected</span>"

    toggle = (
        f"""<form hx-post="/mcp/disable" hx-target="#mcp-{h(name)}" hx-swap="outerHTML" style='display:inline'>
                <input type="hidden" name="name" value="{h(name)}">
                <button type="submit" class="btn-sm">Disable</button>
            </form>"""
        if enabled else
        f"""<form hx-post="/mcp/enable" hx-target="#mcp-{h(name)}" hx-swap="outerHTML" style='display:inline'>
                <input type="hidden" name="name" value="{h(name)}">
                <button type="submit" class="btn-sm">Enable</button>
            </form>"""
    )
    remove = f"""<form hx-post="/mcp/remove" hx-target="#mcp-{h(name)}" hx-swap="delete"
              hx-confirm="Remove {h(name)}?" style='display:inline'>
            <input type="hidden" name="name" value="{h(name)}">
            <button type="submit" class="btn-destroy btn-sm">Remove</button>
        </form>"""

    return f"""<tr id="mcp-{h(name)}">
        <td><code style="font-size:12px">{h(name)}</code></td>
        <td><span class="{cls}">{status}</span></td>
        <td>{tools_cell}</td>
        <td style="color:var(--text-secondary);font-size:12px">{h(cfg.get('description', ''))}</td>
        <td style="white-space:nowrap">{toggle} {remove}</td>
    </tr>"""


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.get("/mcp")
    async def mcp_page(request: Request, user: str = Depends(require_user)):
        """Render the /mcp page showing all configured MCP servers."""
        servers = discover_servers()
        rows = "".join(_render_row(name, cfg) for name, cfg in servers.items())

        return HTMLResponse(layout("MCP", f"""
        <div class="page-header">
            <h1>MCP Servers</h1>
            <p>Model Context Protocol servers that provide additional tools. Tools are loaded lazily
            per agent run via langchain-mcp-adapters.</p>
        </div>
        <div class="page-content">
            <div id="mcp-flash" style="margin-bottom:12px"></div>
            <div class="page-section">
                <div class="table-container">
                    <table>
                        <thead><tr><th>Name</th><th>Status</th><th>Tools</th><th>Description</th><th></th></tr></thead>
                        <tbody>{rows or '<tr><td colspan="5" style="text-align:center;color:var(--text-secondary);padding:24px">No MCP servers configured.</td></tr>'}</tbody>
                    </table>
                </div>
            </div>
            <div class="page-section">
                <h2>Add server</h2>
                <p style="font-size:13px;color:var(--text-secondary);margin:0 0 16px">
                    HTTP/remote servers only. Secrets are fetched from the vault.
                </p>
                <div class="card-box" style="max-width:600px">
                    <form hx-post="/mcp/add" hx-target="#mcp-flash" hx-swap="innerHTML"
                          hx-on::after-request="if(event.detail.successful) this.reset()">
                        <div class="form-control">
                            <label>Name</label>
                            <input type="text" name="name" placeholder="my_server" required>
                        </div>
                        <div class="form-control">
                            <label>Server URL</label>
                            <input type="text" name="url" placeholder="https://mcp.example.com/mcp" required>
                        </div>
                        <div class="form-control">
                            <label>Secrets (comma-separated, optional)</label>
                            <input type="text" name="secrets" placeholder="API_KEY">
                        </div>
                        <button type="submit" class="btn btn-primary">Add server</button>
                    </form>
                </div>
            </div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))

    @r.post("/mcp/add")
    async def mcp_add(request: Request, user: str = Depends(require_user)):
        """Register a new MCP server and test the connection."""
        form = await request.form()
        name = form.get("name", "").strip().replace(".", "_").replace("-", "_")
        url = form.get("url", "").strip()
        secrets = [s.strip() for s in form.get("secrets", "").split(",") if s.strip()]

        if not name or not url:
            return HTMLResponse("<div class='flash flash-error'>Name and URL are required</div>")

        register_server(name, {
            "type": "http",
            "enabled": True,
            "description": f"MCP server: {url}",
            "secrets": secrets,
            "url": url,
        })

        # Test connection
        try:
            from cortex.agent.mcp import build_mcp_client
            client = await build_mcp_client()
            await client.get_tools()
            return HTMLResponse("<div class='flash flash-success'>Server connected</div>")
        except Exception as e:
            return HTMLResponse(f"<div class='flash flash-error'>Registered but connection failed: {h(str(e))}</div>")

    @r.post("/mcp/disable")
    async def mcp_disable(request: Request, user: str = Depends(require_user)):
        """Disable an MCP server (keeps config, stops loading tools)."""
        form = await request.form()
        name = form.get("name", "").strip()
        cfg = get_server_config(name)
        if not cfg:
            return HTMLResponse(f"<tr id='mcp-{h(name)}'><td colspan='5'>Server not found</td></tr>")
        register_server(name, {**cfg, "enabled": False})
        return HTMLResponse(_render_row(name, {**cfg, "enabled": False}))

    @r.post("/mcp/enable")
    async def mcp_enable(request: Request, user: str = Depends(require_user)):
        """Re-enable a disabled MCP server."""
        form = await request.form()
        name = form.get("name", "").strip()
        cfg = get_server_config(name)
        if not cfg:
            return HTMLResponse(f"<tr id='mcp-{h(name)}'><td colspan='5'>Server not found</td></tr>")
        register_server(name, {**cfg, "enabled": True})
        return HTMLResponse(_render_row(name, {**cfg, "enabled": True}))

    @r.post("/mcp/remove")
    async def mcp_remove(request: Request, user: str = Depends(require_user)):
        """Remove an MCP server configuration."""
        form = await request.form()
        remove_server(form.get("name", "").strip())
        return HTMLResponse("")

    return r


router = make_router()
