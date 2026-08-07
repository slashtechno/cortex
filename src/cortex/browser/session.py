"""Thin async wrapper around the `agent-browser` CLI (npm package, installed
in the Dockerfile; see agent-browser.dev).

Every call shells out with `--session <cortex_session_id>` — agent-browser
runs its own background daemon that keeps the actual browser process alive
between CLI invocations, so state (cookies, scroll position, open tabs)
persists across tool calls within one chat session without cortex having to
manage a browser process itself.

This is a real subprocess boundary to an external CLI whose exact flag
behavior can only be fully verified against a running container (Chrome +
daemon). Errors from the CLI are surfaced verbatim rather than swallowed, so
a flag mismatch fails loudly and diagnosably instead of silently no-op'ing.

Real-browser sessions (cortex.real_browser.is_real() -- an explicit
per-session opt-in, never auto-detected) skip all of the above: instead of
`--session`, `_run` passes `--cdp <host>:<port>` so agent-browser attaches
to a Brave instance the user launched themselves on the host (via
`--remote-debugging-port`), rather than spawning its own isolated Chromium.
That instance's traffic never passes through this container at all -- it's
the user's real browser, doing real network I/O on the host -- so it also
never passes through kernel's egress proxy, unlike every other network path
in Cortex. There is deliberately no domain allowlist or scoped-profile
containment on this path (a considered choice, not an oversight -- see
cortex.real_browser's docstring and ARCHITECTURE.md's trust boundary
section): the risk-gate classifier (cortex.tools.spec.risk_check) plus
the user actively watching is the whole safeguard. Because it's one real
browser, not one per cortex session, two sessions with real-browser mode
on at once share the same tabs/state -- there's no per-session isolation
here the way the sandboxed browser has.

The exact interaction between `--cdp` and agent-browser's normal `--session`
daemon-tracking model is unverified against a running install (the CLI's
docs describe them as separate connection modes, not something used
together) -- if this needs adjustment once actually exercised, that's
expected, not a sign the approach is wrong; see this module's own note
above about flag mismatches failing loud by design.

To inspect the CDP endpoint directly (independent of this module, e.g. to
debug a `--cdp` connection issue) -- open chrome://inspect/#remote-debugging
in any Chromium browser and add the target host:port under "Discover
network targets." See ARCHITECTURE.md's "Real-browser mode" section.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil

_BIN = shutil.which("agent-browser") or "agent-browser"
_DEFAULT_TIMEOUT = 30
_SESSION_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$")  # no leading '-' (flag-injection)

# Host:port of kernel's CONNECT proxy that the per-session relay (below)
# forwards to, once it has stamped the request with the real session id.
_KERNEL_PROXY_HOST = os.environ.get("KERNEL_PROXY_HOST", "kernel")
_KERNEL_PROXY_PORT = int(os.environ.get("KERNEL_PROXY_PORT", "8102"))

# session id -> (server, background-serve task, loopback port)
_relays: dict[str, tuple[asyncio.base_events.Server, "asyncio.Task[None]", int]] = {}


class BrowserError(RuntimeError):
    """Raised when the agent-browser CLI returns a non-zero exit or times out."""
    pass


def _check_value(value: str, label: str) -> str:
    """Reject a value that could be smuggled in as a CLI flag instead of the
    plain positional argument it's meant to be (e.g. a "selector" of
    "--profile" or "-p"). Applied to every user/LLM-supplied string that
    reaches the agent-browser subprocess."""
    if value.startswith("-"):
        raise BrowserError(f"{label} may not begin with '-': {value!r}")
    return value


async def _relay_pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    """Bidirectional byte pipe: read from one stream, write to the other.

    Used by _relay_handle to connect the browser's TCP connection to kernel's
    CONNECT proxy once the session-id header has been injected.
    """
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
    """One CONNECT tunnel: read the browser's request, forward it to kernel
    with this session's real id stamped on as X-Session-Id (any X-Session-Id
    the browser itself sent is dropped, not trusted), then pipe bytes.

    Confirmed empirically (10 retries against a 407-challenging stub proxy,
    both via HTTPS_PROXY env and agent-browser's own --proxy flag) that
    headless Chromium never answers a proxy's 407 with Proxy-Authorization --
    so proxy-URL userinfo can't carry session identity here. This loopback
    relay carries it instead: the browser talks to 127.0.0.1:<port>, which
    only a process inside this same container's network namespace can ever
    reach, and the relay is the one thing standing between it and kernel.
    """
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
    """Start (once, cached for the process lifetime) this session's loopback
    relay and return its port."""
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


def _real_browser_cdp_target() -> str:
    """host:port of the user's real browser's CDP endpoint, from
    [real_browser] in config.toml. host.docker.internal resolves to the
    Docker host from inside the cortex container (Docker Desktop/OrbStack
    default; on plain Linux this needs an extra_hosts entry -- see
    docker-compose.yml)."""
    from cortex.config import load as load_config
    cfg = (load_config() or {}).get("real_browser", {}) or {}
    host = os.environ.get("REAL_BROWSER_CDP_HOST", "host.docker.internal")
    port = int(cfg.get("cdp_port") or 9222)
    return f"{host}:{port}"


async def _run(session: str, *args: str, timeout: int = _DEFAULT_TIMEOUT) -> str:
    """Shell out to agent-browser with the given args.

    Isolated sessions route through this session's loopback relay so kernel
    sees the real session id (see this module's docstring). Real-browser
    sessions (cortex.real_browser.is_real()) instead pass --cdp to attach
    to the user's own already-running Brave -- no relay, no kernel proxy,
    since that browser's traffic never transits this container at all.

    Returns stdout on success. Raises BrowserError on non-zero exit or timeout.
    """
    if not _SESSION_RE.match(session):
        raise BrowserError(f"invalid session id: {session!r}")

    from cortex import real_browser as _real_browser
    if _real_browser.is_real(session):
        cdp_target = _real_browser_cdp_target()
        # The container's HTTPS_PROXY/HTTP_PROXY (kernel's CONNECT proxy, see
        # docker-compose.yml) is inherited by every subprocess by default --
        # must be cleared here, or agent-browser's own connection to the CDP
        # endpoint gets routed through kernel too, which can't reach
        # host.docker.internal and isn't the point of this path anyway (see
        # this module's docstring: real-browser traffic is deliberately
        # outside kernel's proxy, not accidentally so).
        env = {**os.environ, "HTTPS_PROXY": "", "HTTP_PROXY": "",
               "NO_PROXY": f"{cdp_target.split(':')[0]},127.0.0.1,localhost",
               "no_proxy": f"{cdp_target.split(':')[0]},127.0.0.1,localhost"}
        proc = await asyncio.create_subprocess_exec(
            _BIN, "--cdp", cdp_target, *args,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env=env,
        )
    else:
        port = await _ensure_relay(session)
        env = {
            **os.environ,
            "HTTPS_PROXY": f"http://127.0.0.1:{port}",
            "HTTP_PROXY": f"http://127.0.0.1:{port}",
            # The container-wide NO_PROXY includes 127.0.0.1 (for the app's own
            # traffic) -- inherited verbatim it would make the browser bypass
            # this relay entirely. Confirmed by checking the running container's
            # env before writing this.
            "NO_PROXY": "",
            "no_proxy": "",
        }
        proc = await asyncio.create_subprocess_exec(
            _BIN, "--session", session, *args,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env=env,
        )
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        raise BrowserError(f"agent-browser {' '.join(args)} timed out after {timeout}s")
    if proc.returncode != 0:
        msg = (err or out).decode(errors="replace").strip()
        raise BrowserError(msg or f"agent-browser {' '.join(args)} failed (exit {proc.returncode})")
    return out.decode(errors="replace").strip()


async def _run_json(session: str, *args: str, timeout: int = _DEFAULT_TIMEOUT) -> dict:
    """Like _run but appends --json and parses the output."""
    raw = await _run(session, *args, "--json", timeout=timeout)
    try:
        return json.loads(raw)
    except Exception:
        return {"raw": raw}


async def open_url(session: str, url: str) -> str:
    """Navigate the browser to a URL."""
    return await _run(session, "open", "--", _check_value(url, "url"))


async def click(session: str, selector: str) -> str:
    """Click an element identified by CSS selector."""
    return await _run(session, "click", "--", _check_value(selector, "selector"))


async def fill(session: str, selector: str, text: str) -> str:
    """Clear and fill a form field identified by CSS selector."""
    return await _run(session, "fill", "--", _check_value(selector, "selector"), text)


async def read(session: str) -> str:
    """Agent-readable text content of the current page.

    agent-browser v0.27 renamed the old `read` subcommand to `snapshot`
    (accessibility tree with refs). The `read` subcommand no longer exists
    and returns "Error: Unknown command: read" — so we call `snapshot`
    instead, which is the correct replacement.
    """
    return await _run(session, "snapshot", timeout=45)


async def screenshot_png(session: str, path: str) -> bytes:
    """Take a screenshot and return the raw PNG bytes.

    The CLI writes the image to `path`; this function reads it back.
    """
    await _run(session, "screenshot", path, timeout=45)
    with open(path, "rb") as f:
        return f.read()


async def ensure_stream(session: str) -> dict:
    """Return {"port": int, ...} for this session's live WebSocket stream.

    agent-browser streaming is on by default per-session (confirmed against
    a real install: `stream enable` errors with "already enabled" the second
    time it's called), so this checks status first and only calls `enable`
    if genuinely off — avoiding a spurious error on the common path. The
    CLI's `--json` output nests everything under a top-level "data" key
    (also confirmed empirically), which this unwraps so callers don't have
    to know that shape.
    """
    status = await stream_status(session)
    if not status.get("enabled"):
        raw = await _run_json(session, "stream", "enable")
        status = raw.get("data") or raw
    return status


async def stream_status(session: str) -> dict:
    """Return the current streaming status for this session's browser."""
    raw = await _run_json(session, "stream", "status")
    return raw.get("data") or raw


async def mouse_click_at(session: str, x: float, y: float) -> None:
    """Simulate a click at viewport coordinates (move + down + up) — used to
    forward a human's click on the streamed frame, where there's no CSS
    selector, only a pixel position."""
    # x/y are floats coerced with str(), not raw user text — no flag-injection
    # surface (a float can't start with an unescaped "-" that argparse-style
    # CLIs would misread as a flag name; agent-browser accepts negative coords
    # as plain numeric args here).
    await _run(session, "mouse", "move", str(x), str(y))
    await _run(session, "mouse", "down")
    await _run(session, "mouse", "up")


async def keyboard_type(session: str, text: str) -> None:
    """Type text into the currently focused element."""
    await _run(session, "keyboard", "type", "--", text)


async def press_key(session: str, key: str) -> None:
    """Press a single key (e.g. 'Enter', 'Escape') in the browser."""
    await _run(session, "press", "--", _check_value(key, "key"))


async def close(session: str) -> None:
    """Best-effort teardown — never raises, called from session-cleanup paths
    that shouldn't fail just because a browser was never opened."""
    try:
        await _run(session, "close", timeout=15)
    except BrowserError:
        pass
    finally:
        _close_relay(session)
