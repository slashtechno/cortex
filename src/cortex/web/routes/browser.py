"""Browser routes — supervised WebSocket proxy and human-takeover controls."""

import asyncio
import json
import os
import re

import websockets
from fastapi import Request, Depends, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse

from cortex.browser.control import take, release, is_held
from cortex.browser.session import (ensure_stream, BrowserError,
                                    mouse_click_at, keyboard_type, press_key)
from cortex.real_browser import is_real as _is_real_browser
from cortex.web.components import icon
from cortex.web.routes.deps import require_user

_SANDBOX_URL = os.environ.get("SANDBOX_URL", "http://sandbox:8104")

# Flag-injection guard: session IDs are used in CLI args, so reject any
# value that could be read as a flag (leading '-') or contain shell chars.
_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$")


def _valid_session_id(sid: str) -> bool:
    return bool(_SESSION_ID_RE.match(sid or ""))


def _same_origin(ws: WebSocket) -> bool:
    """Reject cross-site WebSocket hijacking (CSWSH). Compare Origin to Host
    since browsers don't apply SOP to WS handshakes."""
    origin = ws.headers.get("origin", "")
    host = ws.headers.get("host", "")
    if not origin or not host:
        return False
    from urllib.parse import urlparse
    return urlparse(origin).netloc == host


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.websocket("/browser/ws")
    async def browser_ws(websocket: WebSocket):
        if not _same_origin(websocket):
            await websocket.close(code=4403)
            return
        from cortex.auth import verify_token
        if not websocket.cookies.get("token") or not verify_token(websocket.cookies.get("token", "")):
            await websocket.close(code=4401)
            return
        session_id = websocket.query_params.get("session", "default")
        if not _valid_session_id(session_id):
            await websocket.close(code=4400)
            return
        await websocket.accept()

        if _is_real_browser(session_id):
            # Real-browser mode: agent-browser and its stream server both
            # run locally in this container (see cortex.browser.session's
            # module docstring for why this path can't move to sandbox),
            # so the port ensure_stream returns is reachable at 127.0.0.1
            # right here.
            try:
                status = await ensure_stream(session_id)
                port = status.get("port") or status.get("streamPort")
                if not port:
                    await websocket.send_text(json.dumps({"error": "no stream port"}))
                    await websocket.close()
                    return
            except BrowserError as e:
                await websocket.send_text(json.dumps({"error": str(e)}))
                await websocket.close()
                return
            upstream_url = f"ws://127.0.0.1:{port}"
        else:
            # Isolated mode: agent-browser and its stream server run inside
            # `sandbox`, not here -- connect to sandbox_service's own bridge
            # endpoint, which resolves the (sandbox-local) port and pipes
            # bytes on our behalf. See sandbox_service/__init__.py's
            # /browser/stream/{session_id} route.
            upstream_url = _SANDBOX_URL.replace("http://", "ws://").replace("https://", "wss://")
            upstream_url = f"{upstream_url}/browser/stream/{session_id}"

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

    @r.post("/browser/take-control")
    async def take_control(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        session_id = form.get("session_id") or request.cookies.get("session_id", "default")
        if not _valid_session_id(session_id):
            return HTMLResponse("", status_code=400)
        take(session_id)
        return HTMLResponse('<span class="badge badge-warning">You have control</span>')

    @r.post("/browser/return-control")
    async def return_control(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        session_id = form.get("session_id") or request.cookies.get("session_id", "default")
        if not _valid_session_id(session_id):
            return HTMLResponse("", status_code=400)
        release(session_id)
        return HTMLResponse('<span class="badge badge-success">Agent has control</span>')

    @r.post("/browser/input")
    async def browser_input(request: Request, user: str = Depends(require_user)):
        """Forward one human input event into the browser — only accepted while
        the human holds the take-control lock for this session."""
        body = await request.json()
        session_id = body.get("session_id") or request.cookies.get("session_id", "default")
        if not _valid_session_id(session_id):
            return HTMLResponse("", status_code=400)
        if not is_held(session_id):
            return HTMLResponse("", status_code=409)
        try:
            kind = body.get("type")
            if kind == "click":
                await mouse_click_at(session_id, float(body.get("x", 0)), float(body.get("y", 0)))
            elif kind == "type":
                await keyboard_type(session_id, body.get("text", ""))
            elif kind == "key":
                await press_key(session_id, body.get("key", ""))
        except BrowserError:
            pass
        return HTMLResponse("")

    return r


router = make_router()
