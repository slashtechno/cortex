"""sandbox — runs every raw, agent-directed shell command (workspace_exec).

A separate container from `cortex`, not just a separate OS user inside it:
nothing sensitive lives here (no app source, no cortex_data volume, no
vault/admin-token access), so `dangerous`-tier shell access is bounded by
the container boundary itself, not by in-container file permissions. See
ARCHITECTURE.md / the cortex repo's docker-compose.yml comment block for the
three-container trust-boundary layout (cortex / kernel / sandbox).

One route, no auth beyond normal internal-network placement -- this process
holds no secrets and runs commands at the same privilege the agent already
has in `dangerous` tier, so there's nothing here worth an admin-token gate
(contrast with kernel's admin routes, which guard the vault and skill
approvals).
"""

import asyncio
import os
import re
from pathlib import Path

import httpx
import websockets
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from cortex.sandbox_service import browser as _browser

_WORKSPACE = Path(os.environ.get("SANDBOX_WORKSPACE", "/workspace"))
_KERNEL_PROXY_HOST = os.environ.get("KERNEL_PROXY_HOST", "kernel")
_KERNEL_PROXY_PORT = os.environ.get("KERNEL_PROXY_PORT", "8102")

# Session ids are our own uuid4().hex[:12] or the literal "default" -- never
# accept anything else here. It gets interpolated into a proxy URL's
# userinfo (http://{session_id}@kernel:8102): a plain host:port pair on
# either side of that "@" still resolves to kernel (urllib parses on the
# *last* "@"), so this isn't a proxy-redirect vector, but a permissive
# charset could still corrupt the Basic-Auth encoding or attribute a
# request to the wrong session. Reject anything outside this shape instead
# of guessing what it should have meant.
_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

app = FastAPI()


def _proxy_url(session_id: str) -> str:
    """Build the kernel CONNECT-proxy URL. Always returns a proxy -- there is
    no "unproxied" code path here, so a missing/malformed session id can
    only ever fall back to kernel's own `default` session (its most
    restrictive mode, see egress_state.py), never skip the proxy outright."""
    if not session_id or not _SESSION_ID_RE.match(session_id):
        session_id = "default"
    return f"http://{session_id}@{_KERNEL_PROXY_HOST}:{_KERNEL_PROXY_PORT}"


class ExecRequest(BaseModel):
    command: str
    cwd: str = "/"
    timeout: int = 60
    session_id: str = ""


@app.post("/exec")
async def exec_command(req: ExecRequest) -> dict:
    """Execute a shell command in the sandbox container.

    The command runs in a subprocess confined to the workspace directory.
    All outbound traffic is routed through kernel's CONNECT proxy so
    egress policy is enforced structurally (not via advisory env vars).

    Args:
        req: ExecRequest with command, cwd, timeout, and session_id.

    Returns:
        Dict with returncode, stdout, and stderr.
    """
    _WORKSPACE.mkdir(parents=True, exist_ok=True)
    cwd = (_WORKSPACE / req.cwd.lstrip("/")).resolve()
    if not str(cwd).startswith(str(_WORKSPACE.resolve())):
        return {"returncode": -1, "stdout": "", "stderr": "cwd outside workspace"}
    cwd.mkdir(parents=True, exist_ok=True)

    env = dict(os.environ)
    proxy = _proxy_url(req.session_id)
    env["HTTPS_PROXY"] = proxy
    env["HTTP_PROXY"] = proxy

    try:
        proc = await asyncio.create_subprocess_shell(
            req.command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=str(cwd),
            env=env,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=req.timeout)
        return {
            "returncode": proc.returncode,
            "stdout": stdout.decode(errors="replace"),
            "stderr": stderr.decode(errors="replace"),
        }
    except asyncio.TimeoutError:
        proc.kill()
        return {"returncode": -1, "stdout": "", "stderr": f"Command timed out after {req.timeout}s"}
    except Exception as e:
        return {"returncode": -1, "stdout": "", "stderr": str(e)}


class FetchRequest(BaseModel):
    method: str = "GET"
    url: str
    headers: dict[str, str] = {}
    params: dict[str, str] | None = None
    body: str | None = None
    timeout: int = 30
    session_id: str = ""


@app.post("/fetch")
async def fetch(req: FetchRequest) -> dict:
    """`http_request`'s real network call -- moved here (rather than done in
    `cortex`) so an agent-chosen URL is gated the same structural way
    `workspace_exec` is: this container has no route out except through
    kernel's CONNECT proxy, so there's no env var to skip."""
    proxy = _proxy_url(req.session_id)
    try:
        async with httpx.AsyncClient(timeout=req.timeout, follow_redirects=True, proxy=proxy) as client:
            resp = await client.request(req.method.upper(), req.url, headers=req.headers,
                                        params=req.params, content=req.body)
    except httpx.TimeoutException:
        return {"error": "Request timed out"}
    except httpx.ProxyError as e:
        return {"error": f"Blocked by egress proxy: {e}"}
    except httpx.ConnectError as e:
        return {"error": f"Connection failed: {e}"}
    return {
        "status_code": resp.status_code,
        "reason_phrase": resp.reason_phrase,
        "url": str(resp.url),
        "headers": dict(resp.headers),
        "text": resp.text,
    }


# ── Isolated browser (agent-browser CLI + Chromium, both live in this
# container) -- see sandbox_service/browser.py for the relay that gives
# kernel a real per-session id, ported from cortex.browser.session. Real-
# browser (CDP-attach) sessions never reach here; that path stays in
# cortex, which is the container with a route to host.docker.internal. ──

class BrowserRunRequest(BaseModel):
    session_id: str
    args: list[str]
    timeout: int = 30


@app.post("/browser/run")
async def browser_run(req: BrowserRunRequest) -> dict:
    return await _browser.run(req.session_id, req.args, timeout=req.timeout)


class BrowserScreenshotRequest(BaseModel):
    session_id: str
    timeout: int = 45


@app.post("/browser/screenshot")
async def browser_screenshot(req: BrowserScreenshotRequest) -> dict:
    return await _browser.screenshot(req.session_id, timeout=req.timeout)


class BrowserCloseRequest(BaseModel):
    session_id: str


@app.post("/browser/close")
async def browser_close(req: BrowserCloseRequest) -> dict:
    await _browser.close_session(req.session_id)
    return {"ok": True}


@app.websocket("/browser/stream/{session_id}")
async def browser_stream(websocket: WebSocket, session_id: str):
    """Bridge cortex's WS panel to this session's agent-browser live-stream
    server. That server binds 127.0.0.1 inside THIS container -- only
    reachable from a process sharing this container's network namespace,
    which is exactly what this handler is, so it fetches the port and
    connects to it directly rather than trusting a port handed in from
    outside."""
    if not _browser._SESSION_RE.match(session_id):
        await websocket.close(code=4400)
        return
    await websocket.accept()

    result = await _browser.stream_port(session_id)
    port = result.get("port")
    if not port:
        await websocket.close(code=4404)
        return

    upstream_url = f"ws://127.0.0.1:{port}"
    try:
        async with websockets.connect(upstream_url) as upstream:
            async def pump_up():
                async for msg in upstream:
                    if isinstance(msg, bytes):
                        await websocket.send_bytes(msg)
                    else:
                        await websocket.send_text(msg)

            async def pump_down():
                while True:
                    msg = await websocket.receive()
                    key = "bytes" if msg.get("bytes") is not None else "text"
                    await upstream.send(msg[key])

            done, pending = await asyncio.wait(
                [asyncio.ensure_future(pump_up()),
                 asyncio.ensure_future(pump_down())],
                return_when=asyncio.FIRST_COMPLETED,
            )
            for t in pending:
                t.cancel()
    except (WebSocketDisconnect, ConnectionError, OSError):
        pass
    except Exception:
        pass
