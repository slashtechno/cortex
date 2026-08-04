"""MCP integration via langchain-mcp-adapters.

Replaces the custom cortex/mcp/ client + transports + registry client code.
Server config still comes from cortex/mcp/registry.py (TOML), but tool loading
uses MultiServerMCPClient from langchain-mcp-adapters.
"""

from typing import Any

from langchain_mcp_adapters.client import MultiServerMCPClient

from cortex.mcp.registry import discover_servers
from cortex.vault import get_secret


async def build_mcp_client() -> MultiServerMCPClient:
    """Build a MultiServerMCPClient from the registry, injecting vault secrets."""
    servers = discover_servers()
    config: dict[str, dict[str, Any]] = {}
    for name, cfg in servers.items():
        if not cfg.get("enabled", True):
            continue
        entry: dict[str, Any] = {
            "transport": cfg.get("type", "http"),
            "url": cfg["url"],
        }
        # Inject secrets from vault into headers
        headers: dict[str, str] = {}
        for secret_name in cfg.get("secrets", []):
            val = await get_secret(secret_name, mcp=name)
            if val:
                # Header names: OLLAMA_TOKEN -> Ollama-Token (title case)
                header_name = secret_name.replace("_", "-").title()
                headers[header_name] = val
        if headers:
            entry["headers"] = headers
        config[name] = entry
    return MultiServerMCPClient(config)


async def load_mcp_tools() -> list:
    """Connect to all configured MCP servers and return their LangChain tools."""
    try:
        client = await build_mcp_client()
        tools = await client.get_tools()
        return tools
    except Exception as e:
        import sys
        print(f"[cortex] MCP tool load failed: {e}", file=sys.stderr)
        return []