"""Cortex main entry point — FastAPI app + background agent loop.

Starts the web server, agent loop, scheduler, and heartbeat on startup.
Shuts them all down cleanly on exit. The lifespan context manager handles
initialization order: auth → kernel admin-token registration → MCP registry
check → agent loop → scheduler → heartbeat.

See ARCHITECTURE.md for the container layout and cortex.kernel_client for
why the kernel registration must happen before any request is served.
"""

import asyncio
import os
import sys
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path

from cortex.auth import init as auth_init
from cortex.config import load as load_config
from cortex.scheduler.ledger import record_task


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Start background tasks on startup, clean up on shutdown."""
    # CORTEX_PASSWORD_OVERRIDE forces this password on every startup,
    # overriding Settings -> Password. Leave unset for normal use.
    override = os.environ.get("CORTEX_PASSWORD_OVERRIDE", "")
    effective, was_generated = auth_init(override if override else None)
    if was_generated:
        print(f"[cortex] Generated admin password: {effective}", file=sys.stderr)
        print(f"[cortex] Set CORTEX_PASSWORD_OVERRIDE in .env to force a specific password.", file=sys.stderr)

    # Register this process's kernel admin token before serving any request —
    # see kernel_client.py's module docstring for why the ordering matters.
    from cortex import kernel_client
    await kernel_client.register()
    print(f"[cortex] Registered with kernel", file=sys.stderr)

    # MCP tools are loaded lazily per-run by cortex.agent.mcp (langchain-mcp-adapters).
    # Just verify the registry is readable.
    from cortex.mcp.registry import discover_servers
    servers = discover_servers()
    names = ", ".join(servers.keys()) or "(none)"
    print(f"[cortex] MCP servers configured: {names}", file=sys.stderr)

    # Reconcile any runs left "running" by a previous process (crash,
    # redeploy, the machine sleeping) -- a fresh process can't have any live
    # runs yet, so every marker found here is stale. Must happen before any
    # request is served, so a page load never race-reads a stale marker.
    from cortex import runstate
    orphaned = runstate.reconcile_orphaned_runs()
    if orphaned:
        print(f"[cortex] Reconciled {len(orphaned)} orphaned run(s): {', '.join(orphaned)}", file=sys.stderr)

    # Start agent loop
    from cortex.agent import AgentLoop
    agent = AgentLoop()
    app.state.agent = agent
    agent_task = asyncio.create_task(agent.run())

    # Start scheduler — scheduled tasks run the agent directly in background
    from cortex.scheduler import Scheduler
    import uuid as _uuid

    async def _run_scheduled(message: dict) -> str:
        """Run a scheduled task as an isolated background agent turn."""
        stream_id = message.get("stream_id") or _uuid.uuid4().hex[:12]
        message["stream_id"] = stream_id
        record_task({
            "kind": "scheduled",
            "source": message.get("source", "interactive"),
            "prompt": str(message.get("text", ""))[:100],
            "session_id": message.get("session_id", ""),
            "status": "queued",
        })
        asyncio.create_task(agent._process_message(message))
        return stream_id

    scheduler = Scheduler(_run_scheduled)
    app.state.scheduler = scheduler
    scheduler_task = asyncio.create_task(scheduler.run())

    # Start heartbeat (periodic monitoring turns) if enabled
    from cortex.scheduler.heartbeat import Heartbeat
    config = load_config()
    hb_cfg = config.get("heartbeat", {})
    heartbeat = Heartbeat(
        _run_scheduled,
        interval_minutes=hb_cfg.get("interval_minutes", 30),
        enabled=hb_cfg.get("enabled", False),
    )
    app.state.heartbeat = heartbeat
    heartbeat_task = asyncio.create_task(heartbeat.run())

    print(f"[cortex] Agent loop started", file=sys.stderr)
    print(f"[cortex] Scheduler started", file=sys.stderr)

    # Warm the model list + per-model capability caches in the background so
    # the first /chat render doesn't pay ~1 HTTPS call per model. Runs in a
    # thread (the warm calls are blocking httpx) and is best-effort — the
    # caches also fill lazily on first use if this hasn't finished yet.
    from cortex.agent import warm_model_caches
    asyncio.create_task(asyncio.to_thread(warm_model_caches))

    yield

    # Shutdown
    agent.running = False
    scheduler.running = False
    heartbeat.running = False
    agent_task.cancel()
    scheduler_task.cancel()
    heartbeat_task.cancel()
    print(f"[cortex] Shutdown complete", file=sys.stderr)


# Create the app with lifespan
app = FastAPI(title="Cortex", lifespan=lifespan)


@app.middleware("http")
async def _security_headers(request: Request, call_next):
    """Baseline hardening headers, safe regardless of deployment shape (no
    TLS termination assumed -- that's on whatever you put in front of this,
    e.g. a reverse proxy)."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    return response

# Mount static files with a split cache policy.
#
# Plain StaticFiles emits ETag + Last-Modified (so reloads get a cheap 304)
# but no Cache-Control, so the browser revalidates every asset on every load.
# We differentiate by path because the two kinds of asset want opposite
# policies:
#
#   vendor/*  -- pinned third-party libs (Primer, htmx, Bootstrap Icons).
#                Large, and their content never changes at a given URL, so
#                cache them hard and skip revalidation entirely.
#   app.*     -- our OWN css/js/sw, which change on every deploy. A long
#                max-age here means a deploy ships stale CSS/JS for up to the
#                TTL (this bit us: a new app.css was cached, so a layout rule
#                never took effect). Use no-cache: the browser MUST revalidate,
#                but the ETag still yields a cheap 304 when nothing changed.
#                hx-boost means these load about once per session anyway, so
#                the revalidation cost is negligible.
class CachedStaticFiles(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if response.status_code == 200:
            norm = path.replace("\\", "/")
            if norm.startswith("vendor/"):
                response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            else:
                response.headers["Cache-Control"] = "no-cache"
        return response


_static_dir = Path(__file__).parent / "web" / "static"
if _static_dir.exists():
    app.mount("/static", CachedStaticFiles(directory=str(_static_dir)), name="static")


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    if exc.status_code == 303:
        # An htmx request that lost its session (e.g. the chat pollers after a
        # rebuild rotated the in-memory JWT secret) must NOT get the login page
        # body-swapped into whatever element triggered it -- that stacks a
        # login form inside each polling banner. Respond with HX-Redirect so
        # htmx navigates the whole document to /login instead.
        if request.headers.get("HX-Request") == "true":
            resp = HTMLResponse("", status_code=200)
            resp.headers["HX-Redirect"] = "/login"
            return resp
        return RedirectResponse("/login", status_code=303)
    return HTMLResponse(
        f"<html><body><h1>{exc.status_code}</h1><p>{exc.detail}</p></body></html>",
        status_code=exc.status_code,
    )


# Import and include web routes
from cortex.web import router as web_router
app.include_router(web_router)


def run():
    """Entry point for `cortex` CLI command."""
    import uvicorn
    config = load_config()
    host = config.get("web", {}).get("host", "0.0.0.0")
    port = config.get("web", {}).get("port", 18789)
    uvicorn.run("cortex.main:app", host=host, port=port, reload=False)
