"""HTTPS CONNECT tunnel (port 8102) -- the egress half of kernel. Domain
allowlisting only; for HTTPS this can't see the HTTP method (encrypted), just
host:port. See egress_state.py for the allow/pending logic, shared with the
JSON API's /allowed, /check, /add-domain etc. routes in app.py.

Mode is always looked up from server-side session state, never taken from a
request header -- a client can claim any X-Session-Id it wants, but it can't
set that session's mode to "dangerous" itself (only /set-mode can, and that
route requires the admin token)."""

from __future__ import annotations

import asyncio
import base64
import binascii

from cortex.kernel_service import egress_state


def _session_from_proxy_auth(value: str) -> str | None:
    """Decode a `Proxy-Authorization: Basic <base64(session:anything)>` header
    into a session id. Used by clients (curl, wget, git, pip, ...) that don't
    support a custom CONNECT header but do send Basic proxy auth preemptively
    from a `http://<session>@host:port` proxy URL -- confirmed empirically
    against a real curl invocation, not assumed. Contrast with headless
    Chromium (see browser/session.py's relay), which never sends this
    preemptively even when challenged, so browser traffic can't use this
    path and gets its own loopback relay instead."""
    scheme, _, b64 = value.partition(" ")
    if scheme.lower() != "basic" or not b64:
        return None
    try:
        decoded = base64.b64decode(b64).decode("latin-1", errors="replace")
    except (binascii.Error, ValueError):
        return None
    session, _, _ = decoded.partition(":")
    return session or None


async def _pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    """Bidirectional byte pipe: read from one stream, write to the other.

    Used to connect the client's TCP connection to the upstream target
    once the CONNECT tunnel is established.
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


async def _handle_client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    """Handle one CONNECT request from a client.

    Parses the CONNECT target (host:port), reads headers, resolves the
    session identity (from X-Session-Id or Proxy-Authorization), looks up
    the session's mode from server-side state, checks the domain allowlist,
    and either establishes a tunnel or returns a 403.

    Mode is always looked up from server-side session state, never taken
    from a request header -- a client can claim any X-Session-Id it wants,
    but it can't set that session's mode to "dangerous" itself (only
    /set-mode can, and that route requires the admin token).
    """
    try:
        request_line = await reader.readline()
        if not request_line:
            writer.close()
            return
        parts = request_line.decode("latin-1", errors="replace").split()
        if len(parts) < 2 or parts[0] != "CONNECT":
            writer.write(b"HTTP/1.1 400 Only CONNECT is supported\r\n\r\n")
            await writer.drain()
            writer.close()
            return
        target = parts[1]
        host, _, port_str = target.partition(":")
        port = int(port_str) if port_str else 443

        headers: dict[str, str] = {}
        while True:
            line = await reader.readline()
            if not line or line in (b"\r\n", b"\n"):
                break
            if b":" in line:
                k, _, v = line.decode("latin-1", errors="replace").partition(":")
                headers[k.strip().lower()] = v.strip()

        # mode comes from server-side session state, never the client's own
        # X-Egress-Mode header -- that header is easy for anything on the
        # docker network (e.g. a workspace_exec shell) to set to "dangerous"
        # and skip the allowlist entirely. session_id itself is still
        # client-asserted and not a real credential; see egress_state.py.
        session_id = (
            headers.get("x-session-id")
            or (headers.get("proxy-authorization") and _session_from_proxy_auth(headers["proxy-authorization"]))
            or "default"
        )
        mode = egress_state.load_state().get(session_id, {}).get("mode", "basic")

        if not egress_state.is_allowed(session_id, host, mode):
            if egress_state.is_pending(session_id, host, mode):
                print(f"[PENDING] session={session_id} host={host} — awaiting user approval")
                writer.write(
                    f"HTTP/1.1 403 Domain pending approval\r\nX-Pending-Domain: {host}\r\n\r\n".encode()
                )
            else:
                print(f"[BLOCKED] session={session_id} mode={mode} host={host}")
                writer.write(b"HTTP/1.1 403 Domain not in allowlist\r\n\r\n")
            await writer.drain()
            writer.close()
            return

        print(f"[CONNECT] session={session_id} mode={mode} host={host}:{port}")
        try:
            upstream_reader, upstream_writer = await asyncio.open_connection(host, port)
        except OSError as e:
            writer.write(f"HTTP/1.1 502 {e}\r\n\r\n".encode())
            await writer.drain()
            writer.close()
            return

        writer.write(b"HTTP/1.1 200 Connection Established\r\nProxy-agent: cortex-kernel\r\n\r\n")
        await writer.drain()

        await asyncio.gather(
            _pipe(reader, upstream_writer),
            _pipe(upstream_reader, writer),
            return_exceptions=True,
        )
    except Exception as e:
        print(f"[CONNECT] error: {e}")
        writer.close()


async def serve(port: int) -> None:
    """Start the CONNECT proxy server on the given port.

    Runs forever, accepting CONNECT requests and forwarding them through
    the egress allowlist.
    """
    server = await asyncio.start_server(_handle_client, "0.0.0.0", port)
    print(f"CONNECT proxy on port {port}")
    async with server:
        await server.serve_forever()
