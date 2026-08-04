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
"""

from __future__ import annotations

import asyncio
import json
import re
import shutil

_BIN = shutil.which("agent-browser") or "agent-browser"
_DEFAULT_TIMEOUT = 30
_SESSION_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$")  # no leading '-' (flag-injection)


class BrowserError(RuntimeError):
    pass


def _check_value(value: str, label: str) -> str:
    """Reject a value that could be smuggled in as a CLI flag instead of the
    plain positional argument it's meant to be (e.g. a "selector" of
    "--profile" or "-p"). Applied to every user/LLM-supplied string that
    reaches the agent-browser subprocess."""
    if value.startswith("-"):
        raise BrowserError(f"{label} may not begin with '-': {value!r}")
    return value


async def _run(session: str, *args: str, timeout: int = _DEFAULT_TIMEOUT) -> str:
    if not _SESSION_RE.match(session):
        raise BrowserError(f"invalid session id: {session!r}")
    proc = await asyncio.create_subprocess_exec(
        _BIN, "--session", session, *args,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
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
    raw = await _run(session, *args, "--json", timeout=timeout)
    try:
        return json.loads(raw)
    except Exception:
        return {"raw": raw}


async def open_url(session: str, url: str) -> str:
    return await _run(session, "open", "--", _check_value(url, "url"))


async def click(session: str, selector: str) -> str:
    return await _run(session, "click", "--", _check_value(selector, "selector"))


async def fill(session: str, selector: str, text: str) -> str:
    return await _run(session, "fill", "--", _check_value(selector, "selector"), text)


async def read(session: str) -> str:
    """Agent-readable text content of the current page."""
    return await _run(session, "read", timeout=45)


async def screenshot_png(session: str, path: str) -> bytes:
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
    await _run(session, "keyboard", "type", "--", text)


async def press_key(session: str, key: str) -> None:
    await _run(session, "press", "--", _check_value(key, "key"))


async def close(session: str) -> None:
    """Best-effort teardown — never raises, called from session-cleanup paths
    that shouldn't fail just because a browser was never opened."""
    try:
        await _run(session, "close", timeout=15)
    except BrowserError:
        pass
