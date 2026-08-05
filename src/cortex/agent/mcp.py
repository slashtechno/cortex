"""MCP integration via langchain-mcp-adapters.

Replaces the custom cortex/mcp/ client + transports + registry client code.
Server config still comes from cortex/mcp/registry.py (TOML), but tool loading
uses MultiServerMCPClient from langchain-mcp-adapters.
"""

from typing import Any

from langchain_mcp_adapters.client import MultiServerMCPClient

from cortex.mcp.registry import discover_servers
from cortex.tools.spec import _allowed
from cortex.vault import get_secret


async def build_mcp_client(mode: str = "dangerous") -> MultiServerMCPClient:
    """Build a MultiServerMCPClient from the registry, injecting vault secrets.

    Servers are filtered by permission *before* connecting -- unlike built-in
    tools/skills, MCP tools used to bypass the tier system entirely (every
    configured server's tools were merged in unconditionally, mode never
    consulted). A server with no `permission` set defaults to "ask", not
    "basic" -- anything added later without an explicit tier is safe-by-default
    rather than silently wide open at the lowest tier.
    """
    servers = discover_servers()
    config: dict[str, dict[str, Any]] = {}
    for name, cfg in servers.items():
        if not cfg.get("enabled", True):
            continue
        if not _allowed(cfg.get("permission", "ask"), mode):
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


async def load_mcp_tools(mode: str = "dangerous") -> list:
    """Connect to all configured MCP servers and return their LangChain tools.

    Filters servers by permission tier before connecting. Injects vault
    secrets into server headers. Returns an empty list on any error so a
    single failing MCP server never blocks the agent from running.

    Args:
        mode: The current session mode (basic/ask/dangerous). Servers
              whose permission exceeds this mode are skipped.

    Returns:
        List of LangChain BaseTool objects from all connected servers.
    """
    try:
        client = await build_mcp_client(mode)
        tools = await client.get_tools()
        return tools
    except Exception as e:
        import sys
        print(f"[cortex] MCP tool load failed: {e}", file=sys.stderr)
        return []