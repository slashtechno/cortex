"""MCP transport layer — stdio and HTTP/SSE connections."""

import asyncio
import json
import sys
from abc import ABC, abstractmethod
from typing import Any

import httpx


class MCPTransport(ABC):
    """Abstract base for MCP transport connections."""

    @abstractmethod
    async def send(self, message: dict) -> None:
        """Send a JSON-RPC message."""

    @abstractmethod
    async def receive(self) -> dict | None:
        """Receive a JSON-RPC message. Returns None on close."""

    @abstractmethod
    async def close(self) -> None:
        """Close the transport."""


class StdioTransport(MCPTransport):
    """MCP transport over subprocess stdin/stdout."""

    def __init__(self, command: list[str], env: dict[str, str] | None = None):
        self._proc: asyncio.subprocess.Process | None = None
        self._command = command
        self._env = env
        self._reader: asyncio.StreamReader | None = None
        self._buffer = ""

    async def connect(self) -> None:
        self._proc = await asyncio.create_subprocess_exec(
            *self._command,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=self._env,
        )
        self._reader = self._proc.stdout

    async def send(self, message: dict) -> None:
        if not self._proc or not self._proc.stdin:
            raise RuntimeError("Transport not connected")
        line = json.dumps(message) + "\n"
        self._proc.stdin.write(line.encode())
        await self._proc.stdin.drain()

    async def receive(self) -> dict | None:
        if not self._reader:
            raise RuntimeError("Transport not connected")
        while True:
            # Check for newline in buffer
            if "\n" in self._buffer:
                line, self._buffer = self._buffer.split("\n", 1)
                return json.loads(line)
            # Read more
            chunk = await self._reader.read(4096)
            if not chunk:
                return None
            self._buffer += chunk.decode(errors="replace")

    async def close(self) -> None:
        if self._proc:
            self._proc.terminate()
            try:
                await asyncio.wait_for(self._proc.wait(), timeout=5)
            except asyncio.TimeoutError:
                self._proc.kill()
            self._proc = None


class HTTPTransport(MCPTransport):
    """MCP transport over HTTP with SSE (Streamable HTTP).

    The MCP Streamable HTTP protocol:
    1. Client sends a POST with JSON-RPC message
    2. Server responds with SSE events (Content-Type: text/event-stream)
    3. Each event has `event: message` and `data: <json>`
    4. Session ID is tracked via Mcp-Session-Id header
    """

    def __init__(self, url: str, headers: dict[str, str] | None = None):
        self._url = url.rstrip("/")
        self._headers = headers or {}
        self._client: httpx.AsyncClient | None = None
        self._session_id: str | None = None
        self._pending_responses: dict[int, dict] = {}

    async def connect(self) -> None:
        self._client = httpx.AsyncClient(timeout=30)

    async def send(self, message: dict) -> dict:
        """Send a JSON-RPC message via HTTP POST and parse SSE response."""
        if not self._client:
            raise RuntimeError("Transport not connected")

        headers = {
            **self._headers,
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id

        resp = await self._client.post(
            self._url,
            json=message,
            headers=headers,
        )

        # Track session ID from response
        if "mcp-session-id" in resp.headers:
            self._session_id = resp.headers["mcp-session-id"]

        content_type = resp.headers.get("content-type", "")

        if not resp.text.strip():
            # Empty response (e.g., for notifications)
            return {}

        if "text/event-stream" in content_type:
            # Parse SSE response
            return self._parse_sse(resp.text)
        else:
            # JSON response
            return resp.json()

    async def receive(self) -> dict | None:
        """For HTTP transport, messages come inline in send()."""
        return None

    def _parse_sse(self, text: str) -> dict:
        """Parse SSE (Server-Sent Events) response.

        Format:
            event: message
            data: {"jsonrpc":"2.0","result":{...},"id":1}
        """
        data_line = None
        for line in text.split("\n"):
            line = line.strip()
            if line.startswith("data: "):
                data_line = line[6:]
            elif line == "data:":
                data_line = ""

        if data_line is not None:
            return json.loads(data_line)
        raise ValueError(f"No SSE data found in response: {text[:200]}")

    async def close(self) -> None:
        if self._client:
            await self._client.aclose()
            self._client = None
