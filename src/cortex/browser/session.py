"""Thin async wrapper around the `agent-browser` CLI (npm package, installed
in the Dockerfile; see agent-browser.dev).

Isolated sessions never run the CLI in this container -- they're an RPC to
`sandbox` (see sandbox_service/browser.py), which is where agent-browser and
Chromium actually run for that path. That keeps the browser doing the same
thing `workspace_exec` already does: an agent-chosen action (a URL, in this
case) executes in the network-isolated container, so containment is
structural rather than an env var kernel merely hopes the process honors.
This module's functions keep their exact signatures either way, so callers
(cortex.tools.browser, web/routes/browser.py) don't know or care which path
a given session is on.

Real-browser sessions (cortex.real_browser.is_real() -- an explicit
per-session opt-in, never auto-detected) skip all of the above: instead of
an RPC to sandbox, `_run` shells out locally with `--cdp <url>` (built from
[real_browser] config -- see `_run_cdp`) so agent-browser attaches to a
Chromium-based browser the user launched themselves on the host (via
`--remote-debugging-port`, or a runtime remote-debugging toggle some
browsers expose), rather than spawning its own
isolated Chromium. That instance's traffic never passes through this
container OR sandbox at all -- it's the user's real browser, doing real
network I/O on the host -- so it also never passes through kernel's egress
proxy, unlike every other network path in Cortex. There is deliberately no
domain allowlist or scoped-profile containment on this path (a considered
choice, not an oversight -- see cortex.real_browser's docstring and
ARCHITECTURE.md's trust boundary section): the risk-gate classifier
(cortex.tools.spec.risk_check) plus the user actively watching is the whole
safeguard. This path has to stay local to this container specifically
because `sandbox` is on the `internal` Docker network only -- it has no
route to host.docker.internal, only `cortex` does (see docker-compose.yml).

The exact interaction between `--cdp` and agent-browser's normal `--session`
daemon-tracking model is unverified against a running install (the CLI's
docs describe them as separate connection modes, not something used
together) -- if this needs adjustment once actually exercised, that's
expected, not a sign the approach is wrong.

To inspect the CDP endpoint directly (independent of this module, e.g. to
debug a `--cdp` connection issue) -- open chrome://inspect/#remote-debugging
in any Chromium browser and add the target host:port under "Discover
network targets." See ARCHITECTURE.md's "Real-browser mode" section.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import shutil
import socket

import httpx

_BIN = shutil.which("agent-browser") or "agent-browser"
_DEFAULT_TIMEOUT = 30
# agent-browser's `open` waits on the page's `load` event with no CLI flag to
# ask for anything looser (confirmed: `agent-browser open --help` exposes no
# wait-strategy option, and the compiled binary isn't introspectable further).
# Some sites (ad/analytics-heavy, long-polling) never fire `load` cleanly, so
# `open` eats the full timeout even though the page is actually usable much
# sooner -- confirmed live: browser_read succeeded in 0.2s immediately after
# an `open` timeout on such a site, meaning the page was ready well before
# the 30s mark. agent-browser's browser is a persistent process the CLI just
# talks to, not something tied to this specific `open` invocation's
# lifetime -- confirmed live (BUGS.md #8): navigation kept happening in the
# background regardless of whether our CLI wrapper was still waiting on it,
# which is why cutting this timeout doesn't lose in-flight navigations.
# `open` is no longer the readiness gate at all -- agent/tools.py's
# _browser_read now retries internally with backoff and is the actual
# "wait until ready" primitive (mirrors Playwright MCP's pattern of
# separating navigate from wait-for-content). This just needs to be long
# enough for agent-browser to accept the navigation command, not for the
# page to fully settle.
_OPEN_TIMEOUT = 6
_SESSION_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$")  # no leading '-' (flag-injection)
_SANDBOX_URL = os.environ.get("SANDBOX_URL", "http://sandbox:8104")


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


async def _run_cdp(session: str, *args: str, timeout: int) -> str:
    """Real-browser (--cdp) path: local subprocess in this container, see
    module docstring for why this can't move to sandbox."""
    cdp_target = _real_browser_cdp_target()
    # agent-browser's --cdp flag only accepts a bare port (implying
    # localhost) or a full ws://.../http://... URL -- NOT "host:port"
    # (confirmed empirically: "host.docker.internal:9222" is rejected with
    # "Invalid CDP target ... Use ws://, http://, or a port number").
    #
    # Chromium's DevTools HTTP server also rejects requests whose Host
    # header isn't an IP literal or "localhost" (its own anti-DNS-rebinding
    # check) -- confirmed empirically: a request with Host: host.docker.
    # internal gets a 500, the identical request with Host: <its resolved
    # IP> gets 200. agent-browser sets its Host header from the URL it's
    # given, so the hostname must be resolved to an IP here first.
    cdp_host, _, cdp_port = cdp_target.rpartition(":")
    try:
        cdp_host = socket.gethostbyname(cdp_host)
    except socket.gaierror:
        pass  # already an IP, or unresolvable -- let agent-browser's own error surface
    cdp_url = f"http://{cdp_host}:{cdp_port}"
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
        _BIN, "--cdp", cdp_url, *args,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        env=env,
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except ProcessLookupError:
            pass  # already exited between the timeout firing and this call
        raise BrowserError(f"agent-browser {' '.join(args)} timed out after {timeout}s")
    if proc.returncode != 0:
        msg = (err or out).decode(errors="replace").strip()
        raise BrowserError(msg or f"agent-browser {' '.join(args)} failed (exit {proc.returncode})")
    return out.decode(errors="replace").strip()


async def _run_isolated(session: str, *args: str, timeout: int) -> str:
    """Isolated-session path: RPC to sandbox_service, which runs agent-browser
    itself (see sandbox_service/browser.py)."""
    async with httpx.AsyncClient(timeout=timeout + 10) as client:
        try:
            resp = await client.post(f"{_SANDBOX_URL}/browser/run", json={
                "session_id": session, "args": list(args), "timeout": timeout,
            })
        except httpx.TimeoutException:
            raise BrowserError(f"agent-browser {' '.join(args)} timed out after {timeout}s")
        except httpx.ConnectError as e:
            raise BrowserError(f"sandbox unreachable: {e}")
        resp.raise_for_status()
        data = resp.json()
    if "error" in data:
        raise BrowserError(data["error"])
    return data.get("stdout", "")


async def _run(session: str, *args: str, timeout: int = _DEFAULT_TIMEOUT) -> str:
    """Dispatch to the CDP (real-browser) or isolated (sandbox RPC) path.

    Returns stdout on success. Raises BrowserError on non-zero exit, RPC
    failure, or timeout.
    """
    if not _SESSION_RE.match(session):
        raise BrowserError(f"invalid session id: {session!r}")

    from cortex import real_browser as _real_browser
    if _real_browser.is_real(session):
        return await _run_cdp(session, *args, timeout=timeout)
    return await _run_isolated(session, *args, timeout=timeout)


async def _run_json(session: str, *args: str, timeout: int = _DEFAULT_TIMEOUT) -> dict:
    """Like _run but appends --json and parses the output."""
    raw = await _run(session, *args, "--json", timeout=timeout)
    try:
        return json.loads(raw)
    except Exception:
        return {"raw": raw}


async def open_url(session: str, url: str) -> str:
    """Navigate the browser to a URL."""
    return await _run(session, "open", "--", _check_value(url, "url"), timeout=_OPEN_TIMEOUT)


async def click(session: str, selector: str) -> str:
    """Click by CSS selector, XPath, or '@eN' ref (all three native)."""
    return await _run(session, "click", "--", _check_value(selector, "selector"))


async def get_box(session: str, selector: str) -> tuple[float, float, float, float] | None:
    """Bounding box (x, y, width, height) of an element, or None if it
    can't be resolved. `click`'s own ref resolution can fail on an element
    that resolves fine here (confirmed live: a real, visible cookie-consent
    button -- likely shadow-DOM-based) -- see agent/tools.py's
    _browser_click for the coordinate-click fallback this enables."""
    try:
        raw = await _run(session, "get", "box", _check_value(selector, "selector"))
    except BrowserError:
        return None
    values: dict[str, float] = {}
    for line in raw.splitlines():
        key, _, val = line.partition(":")
        try:
            values[key.strip()] = float(val.strip())
        except ValueError:
            continue
    if {"x", "y", "width", "height"} <= values.keys():
        return values["x"], values["y"], values["width"], values["height"]
    return None


async def fill(session: str, selector: str, text: str) -> str:
    """Clear and fill by CSS selector, XPath, or '@eN' ref (all three native)."""
    return await _run(session, "fill", "--", _check_value(selector, "selector"), text)


async def read(session: str) -> str:
    """Accessibility-tree snapshot of the current page (agent-browser v0.27
    renamed `read` to `snapshot`). --compact drops empty structural noise
    only, not content."""
    return await _run(session, "snapshot", "--compact", timeout=45)


async def read_interactive(session: str) -> str:
    """Compact, interactive-elements-only snapshot -- for a fresh set of
    refs when an earlier one has gone stale (see agent/tools.py's
    _stale_ref_error)."""
    return await _run(session, "snapshot", "--compact", "--interactive", timeout=45)


async def screenshot_png(session: str, path: str) -> bytes:
    """Take a screenshot and return the raw PNG bytes.

    Real-browser sessions: the CLI writes the image to `path` in this
    container and this reads it back, same as before. Isolated sessions:
    the screenshot is taken and read back inside `sandbox` (its filesystem,
    not this container's -- `path` is unused there), then handed back
    base64-encoded over the RPC; `path` only matters for the CDP path.
    """
    if not _SESSION_RE.match(session):
        raise BrowserError(f"invalid session id: {session!r}")

    from cortex import real_browser as _real_browser
    if _real_browser.is_real(session):
        await _run_cdp(session, "screenshot", path, timeout=45)
        with open(path, "rb") as f:
            return f.read()

    async with httpx.AsyncClient(timeout=55) as client:
        try:
            resp = await client.post(f"{_SANDBOX_URL}/browser/screenshot", json={
                "session_id": session, "timeout": 45,
            })
        except httpx.TimeoutException:
            raise BrowserError("screenshot timed out")
        except httpx.ConnectError as e:
            raise BrowserError(f"sandbox unreachable: {e}")
        resp.raise_for_status()
        data = resp.json()
    if "error" in data:
        raise BrowserError(data["error"])
    return base64.b64decode(data["data_b64"])


async def ensure_stream(session: str) -> dict:
    """Return {"port": int, ...} for this session's live WebSocket stream.

    agent-browser streaming is on by default per-session (confirmed against
    a real install: `stream enable` errors with "already enabled" the second
    time it's called), so this checks status first and only calls `enable`
    if genuinely off — avoiding a spurious error on the common path. The
    CLI's `--json` output nests everything under a top-level "data" key
    (also confirmed empirically), which this unwraps so callers don't have
    to know that shape.

    For isolated sessions, this port lives inside `sandbox`'s network
    namespace, not this container's -- callers must connect via
    sandbox_service's /browser/stream/{session_id} WS bridge, not directly
    to this port (see web/routes/browser.py).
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


async def list_tabs(session: str) -> list[dict]:
    """List this session's open tabs -- {active, label, tabId, title, url,
    type} per tab. agent-browser doesn't auto-follow a click that opens a
    new tab, so this (+ switch_tab) is how a caller finds and follows one."""
    raw = await _run_json(session, "tab", "list")
    data = raw.get("data") or raw
    return data.get("tabs", [])


async def switch_tab(session: str, tab_id: str) -> str:
    """Make `tab_id` (an id like 't2', or a label, from list_tabs) this
    session's current tab -- subsequent click/read/etc. calls act on it."""
    return await _run(session, "tab", _check_value(tab_id, "tab_id"))


async def mouse_click_at(session: str, x: float, y: float) -> None:
    """Simulate a click at viewport coordinates (move + down + up) — used to
    forward a human's click on the streamed frame, where there's no CSS
    selector, only a pixel position."""
    # round() to plain ints, not str(x)/str(y) -- confirmed live that
    # agent-browser's `mouse move` silently fails ("Missing arguments") on
    # a decimal-point float string like "456.0", even though nothing in its
    # own --help says integers-only; whole-number strings work fine. A
    # rounded pixel position is precise enough for a click target anyway.
    await _run(session, "mouse", "move", str(round(x)), str(round(y)))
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
    if not _SESSION_RE.match(session):
        return
    from cortex import real_browser as _real_browser
    if _real_browser.is_real(session):
        try:
            await _run_cdp(session, "close", timeout=15)
        except BrowserError:
            pass
        return
    async with httpx.AsyncClient(timeout=20) as client:
        try:
            await client.post(f"{_SANDBOX_URL}/browser/close", json={"session_id": session})
        except httpx.HTTPError:
            pass
