"""Isolated-browser process management, moved here from `cortex` so the
`agent-browser` subprocess (and the Chromium it drives) lives in the
network-isolated container rather than the one with real internet access.

This is a straight port of what used to be `cortex.browser.session`'s
isolated-session path (loopback relay included -- headless Chromium never
answers a proxy's 407 with Proxy-Authorization, confirmed empirically, so
the session-in-proxy-userinfo trick `/exec` and `/fetch` use doesn't work
here; a per-session relay stamps the real session id on instead). Real-
browser (CDP-attach-to-the-user's-own-Chromium-based-browser) sessions are NOT handled here
-- `sandbox` has no route to `host.docker.internal` (it's on the `internal`
network only), so that path stays in `cortex`, which already has the host
route it needs. See docker-compose.yml and cortex.browser.session.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import shutil
import uuid
from pathlib import Path

_BIN = shutil.which("agent-browser") or "agent-browser"
_DEFAULT_TIMEOUT = 30
_SESSION_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$")  # no leading '-' (flag-injection)
_WORKSPACE = Path(os.environ.get("SANDBOX_WORKSPACE", "/workspace"))

_KERNEL_PROXY_HOST = os.environ.get("KERNEL_PROXY_HOST", "kernel")
_KERNEL_PROXY_PORT = int(os.environ.get("KERNEL_PROXY_PORT", "8102"))

# session id -> (server, background-serve task, loopback port)
_relays: dict[str, tuple[asyncio.base_events.Server, "asyncio.Task[None]", int]] = {}


class BrowserError(RuntimeError):
    pass


async def _relay_pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while True:
            chunk = await reader.read(65536)
            if not chunk:
                break
            writer.write(chunk)
            await writer.drain()
    except (ConnectionResetError, BrokenPipeError):
        pass
    finally:
        writer.close()


async def _relay_handle(session: str, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    """One CONNECT tunnel: strip any X-Session-Id the browser itself sent
    (not trusted), stamp this session's real id on instead, forward to
    kernel, then pipe bytes. Ported verbatim from cortex.browser.session --
    see that module's history for the empirical basis (10 retries against a
    407-challenging stub proxy confirming headless Chromium never answers
    with Proxy-Authorization)."""
    try:
        request_line = await reader.readline()
        if not request_line:
            writer.close()
            return
        header_lines: list[bytes] = []
        while True:
            line = await reader.readline()
            if not line or line in (b"\r\n", b"\n"):
                break
            if not line.lower().startswith(b"x-session-id:"):
                header_lines.append(line)

        try:
            upstream_reader, upstream_writer = await asyncio.open_connection(
                _KERNEL_PROXY_HOST, _KERNEL_PROXY_PORT)
        except OSError:
            writer.write(b"HTTP/1.1 502 Bad Gateway\r\n\r\n")
            await writer.drain()
            writer.close()
            return

        upstream_writer.write(request_line)
        upstream_writer.write(f"X-Session-Id: {session}\r\n".encode())
        for line in header_lines:
            upstream_writer.write(line)
        upstream_writer.write(b"\r\n")
        await upstream_writer.drain()

        await asyncio.gather(
            _relay_pipe(reader, upstream_writer),
            _relay_pipe(upstream_reader, writer),
            return_exceptions=True,
        )
    except Exception:
        writer.close()


async def _ensure_relay(session: str) -> int:
    existing = _relays.get(session)
    if existing is not None:
        return existing[2]
    server = await asyncio.start_server(
        lambda r, w: _relay_handle(session, r, w), "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]
    task = asyncio.ensure_future(server.serve_forever())
    _relays[session] = (server, task, port)
    return port


def _close_relay(session: str) -> None:
    existing = _relays.pop(session, None)
    if existing is None:
        return
    server, task, _ = existing
    task.cancel()
    server.close()


async def run(session: str, args: list[str], timeout: int = _DEFAULT_TIMEOUT) -> dict:
    """Shell out to agent-browser for an isolated session. Returns
    {"stdout": str} on success or {"error": str} -- never raises, so this
    is safe to call directly from an RPC handler."""
    if not _SESSION_RE.match(session):
        return {"error": f"invalid session id: {session!r}"}

    port = await _ensure_relay(session)
    env = {
        **os.environ,
        "HTTPS_PROXY": f"http://127.0.0.1:{port}",
        "HTTP_PROXY": f"http://127.0.0.1:{port}",
        "NO_PROXY": "",
        "no_proxy": "",
    }
    try:
        proc = await asyncio.create_subprocess_exec(
            _BIN, "--session", session, *args,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env=env,
        )
        out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except ProcessLookupError:
            pass  # already exited between the timeout firing and this call
        return {"error": f"agent-browser {' '.join(args)} timed out after {timeout}s"}
    if proc.returncode != 0:
        msg = (err or out).decode(errors="replace").strip()
        return {"error": msg or f"agent-browser {' '.join(args)} failed (exit {proc.returncode})"}
    return {"stdout": out.decode(errors="replace").strip()}


async def run_json(session: str, args: list[str], timeout: int = _DEFAULT_TIMEOUT) -> dict:
    result = await run(session, [*args, "--json"], timeout=timeout)
    if "error" in result:
        return result
    try:
        return {"data": json.loads(result["stdout"])}
    except Exception:
        return {"data": {"raw": result["stdout"]}}


async def screenshot(session: str, timeout: int = 45) -> dict:
    """Run a screenshot to a tmp path inside this container's workspace,
    read it back, and return it base64-encoded -- the file itself never
    needs to leave this container's filesystem."""
    tmp_path = _WORKSPACE / f".browser-screenshot-{uuid.uuid4().hex}.png"
    result = await run(session, ["screenshot", str(tmp_path)], timeout=timeout)
    if "error" in result:
        return result
    try:
        data = tmp_path.read_bytes()
    except OSError as e:
        return {"error": str(e)}
    finally:
        tmp_path.unlink(missing_ok=True)
    return {"data_b64": base64.b64encode(data).decode()}


async def stream_port(session: str) -> dict:
    """Ensure this session's live-stream server is enabled and return its
    local port (127.0.0.1, inside this container -- callers here bridge to
    it, they don't hand the port out)."""
    status = (await run_json(session, ["stream", "status"])).get("data") or {}
    status = status.get("data") or status
    if not status.get("enabled"):
        raw = (await run_json(session, ["stream", "enable"])).get("data") or {}
        status = raw.get("data") or raw
    port = status.get("port") or status.get("streamPort")
    if not port:
        return {"error": "no stream port"}
    return {"port": port}


async def close_session(session: str) -> None:
    """Best-effort teardown -- never raises."""
    try:
        await run(session, ["close"], timeout=15)
    except Exception:
        pass
    finally:
        _close_relay(session)
