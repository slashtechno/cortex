"""MCP module — registry/config for MCP servers.

Server connection + tool loading is handled by cortex.agent.mcp
(langchain-mcp-adapters). This module just keeps the TOML registry.
"""

from cortex.mcp.registry import discover_servers, register_server, remove_server, get_server_config

__all__ = ["discover_servers", "register_server", "remove_server", "get_server_config"]