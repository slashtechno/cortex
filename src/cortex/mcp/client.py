"""MCP client — connects to MCP servers, discovers and calls tools.

Uses JSON-RPC 2.0 over stdio or HTTP transport.
"""

import asyncio
import json
import uuid
from typing import Any

from cortex.mcp.transports import MCPTransport, StdioTransport, HTTPTransport


class MCPClient:
    """A single MCP server connection. Discovers tools and executes them."""

    def __init__(self, name: str, transport: MCPTransport):
        self.name = name
        self._transport = transport
        self._tools: list[dict] = []
        self._connected = False
        self._request_id = 0

    async def connect(self) -> None:
        """Connect to the MCP server and initialize."""
        await self._transport.connect()

        # Initialize
        await self._request("initialize", {
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": {"name": "cortex", "version": "0.1.0"},
        })

        # Notify initialized
        await self._notify("notifications/initialized")

        # Discover tools
        result = await self._request("tools/list", {})
        self._tools = result.get("tools", [])
        self._connected = True

    async def disconnect(self) -> None:
        """Disconnect from the MCP server."""
        await self._transport.close()
        self._connected = False

    @property
    def tools(self) -> list[dict]:
        """Discovered tools with MCP-prefixed names."""
        return [
            {
                "name": f"{self.name}_{t['name']}",
                "original_name": t["name"],
                "description": t.get("description", ""),
                "inputSchema": t.get("inputSchema", t.get("parameters", {})),
                "_mcp_server": self.name,
            }
            for t in self._tools
        ]

    async def call_tool(self, tool_name: str, arguments: dict) -> dict:
        """Call a tool on the MCP server."""
        result = await self._request("tools/call", {
            "name": tool_name,
            "arguments": arguments,
        })
        # Extract text content from MCP result
        content = result.get("content", [])
        text_parts = [
            item.get("text", "") for item in content
            if item.get("type") == "text"
        ]
        return {
            "result": "\n".join(text_parts),
            "isError": result.get("isError", False),
            "_raw": result,
        }

    async def _request(self, method: str, params: dict) -> dict:
        """Send a JSON-RPC request and wait for response."""
        self._request_id += 1
        msg = {
            "jsonrpc": "2.0",
            "id": self._request_id,
            "method": method,
            "params": params,
        }

        if isinstance(self._transport, HTTPTransport):
            resp = await self._transport.send(msg)
            if "error" in resp:
                raise RuntimeError(f"MCP error: {resp['error']}")
            return resp.get("result", {})

        await self._transport.send(msg)
        while True:
            resp = await self._transport.receive()
            if resp is None:
                raise ConnectionError("MCP server closed connection")
            if resp.get("id") == self._request_id:
                if "error" in resp:
                    raise RuntimeError(f"MCP error: {resp['error']}")
                return resp.get("result", {})

    async def _notify(self, method: str) -> None:
        """Send a JSON-RPC notification (no response expected)."""
        msg = {
            "jsonrpc": "2.0",
            "method": method,
        }
        if isinstance(self._transport, HTTPTransport):
            # HTTP transport returns response even for notifications
            await self._transport.send(msg)
        else:
            await self._transport.send(msg)


class MCPManager:
    """Manages multiple MCP server connections."""

    def __init__(self):
        self._clients: dict[str, MCPClient] = {}

    async def add_http(self, name: str, url: str, headers: dict | None = None) -> MCPClient:
        """Add an HTTP-based MCP server."""
        transport = HTTPTransport(url, headers)
        client = MCPClient(name, transport)
        await client.connect()
        self._clients[name] = client
        return client

    async def remove(self, name: str) -> None:
        """Remove an MCP server."""
        if name in self._clients:
            await self._clients[name].disconnect()
            del self._clients[name]

    def get_client(self, name: str) -> MCPClient | None:
        """Get a client by name."""
        return self._clients.get(name)

    def get_all_tools(self) -> list[dict]:
        """Get all tools from all connected MCP servers."""
        tools = []
        for client in self._clients.values():
            tools.extend(client.tools)
        return tools

    async def call_tool(self, full_name: str, arguments: dict) -> dict:
        """Call a tool by its full name (server_tool)."""
        server_name, _, tool_name = full_name.partition("_")
        client = self._clients.get(server_name)
        if not client:
            return {"error": f"MCP server '{server_name}' not found"}
        return await client.call_tool(tool_name, arguments)

    async def disconnect_all(self) -> None:
        """Disconnect all MCP servers."""
        for client in self._clients.values():
            await client.disconnect()
        self._clients.clear()
