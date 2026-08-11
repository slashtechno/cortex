"""MCP integration via langchain-mcp-adapters.

Replaces the custom cortex/mcp/ client + transports + registry client code.
Server config still comes from cortex/mcp/registry.py (TOML), but tool loading
uses MultiServerMCPClient from langchain-mcp-adapters.

Unlike built-in/skill tools, MCP safety is classified per *tool*, not per
server (a server can mix a read-only search tool with a destructive delete
tool) -- see _tool_safe(). The MCP spec lets a server declare this itself via
optional tool annotations (`readOnlyHint`); langchain-mcp-adapters surfaces
those on `StructuredTool.metadata`. Most servers don't bother declaring them,
so each server also carries a `default_safe` fallback (editable on the /mcp
page) used only for tools with no declared hint -- defaults to False
(fail closed), matching cortex.tools.spec's "unknown state is the most
restrictive one" rule.
"""

from typing import Any

from langchain_mcp_adapters.client import MultiServerMCPClient

from cortex.mcp.registry import discover_servers
from cortex.tools.spec import format_call, _needs_capability_check
from cortex.vault import get_secret


async def build_mcp_client() -> MultiServerMCPClient:
    """Build a MultiServerMCPClient from the registry, injecting vault secrets.

    Connects every *enabled* server regardless of mode -- tool-level safety
    (not server-level) decides what's usable in a given mode, so filtering
    has to happen after fetching each server's tools, in load_mcp_tools.
    """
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


def _tool_safe(tool, default_safe: bool) -> bool:
    """Is this MCP tool safe to run without asking?

    Prefers the server's own per-tool `readOnlyHint` annotation when
    present; falls back to the server's `default_safe` config otherwise.
    """
    hint = (tool.metadata or {}).get("readOnlyHint")
    return bool(hint) if isinstance(hint, bool) else default_safe


def _gate_mcp_tool(tool, capability: str) -> None:
    """Swap an unsafe MCP tool's coroutine for a gated wrapper, in place.

    Mirrors cortex.tools.spec._build_tool's gating for built-in/skill tools
    (pausing via langgraph's interrupt() rather than returning a "please
    wait" string -- see that function's docstring) -- MCP tools have no
    ToolSpec to attach safe=False to, so the wrapping happens here instead,
    keyed per (server, tool) rather than per ToolSpec. No risk-classifier
    check here, matching the pre-migration behavior -- only built-in tools
    with an explicit capability get that second check.
    """
    orig_coroutine = tool.coroutine

    async def _gated(**kwargs):
        if _needs_capability_check(capability):
            from langgraph.types import interrupt
            detail = format_call(tool.name, kwargs)
            decision = interrupt({"capability": capability, "detail": detail, "note": ""})
            if decision != "approved":
                return (f"Access to '{capability}' was denied for this call. Do not retry it "
                        "-- try another approach or ask the user.")
        return await orig_coroutine(**kwargs)

    tool.coroutine = _gated


async def load_mcp_tools(mode: str = "dangerous") -> list:
    """Connect to all enabled MCP servers and return their LangChain tools,
    filtered and gated per-tool for the given mode.

    Basic mode drops every unsafe tool. Ask mode keeps them but wraps each
    via interrupt() under a per-(server, tool) capability, so approving one
    tool doesn't silently approve the rest of the server. Dangerous mode
    keeps everything ungated. Returns an empty list on any error so a
    single failing MCP server never blocks the agent from running.

    Args:
        mode: The current session mode (basic/ask/dangerous).

    Returns:
        List of LangChain BaseTool objects, safety-stamped on
        `tool.metadata["cortex_safe"]` for UI/API consumers (see
        cortex.tools.discover).
    """
    try:
        servers = discover_servers()
        client = await build_mcp_client()
        all_tools = []
        for name, cfg in servers.items():
            if not cfg.get("enabled", True):
                continue
            try:
                tools = await client.get_tools(server_name=name)
            except Exception as e:
                import sys
                print(f"[cortex] MCP server '{name}' tool load failed: {e}", file=sys.stderr)
                continue
            default_safe = bool(cfg.get("default_safe", False))
            for tool in tools:
                safe = _tool_safe(tool, default_safe)
                tool.metadata = {**(tool.metadata or {}), "cortex_safe": safe}
                if not safe:
                    if mode == "basic":
                        continue
                    if mode == "ask":
                        _gate_mcp_tool(tool, f"mcp:{name}:{tool.name}")
                all_tools.append(tool)
        return all_tools
    except Exception as e:
        import sys
        print(f"[cortex] MCP tool load failed: {e}", file=sys.stderr)
        return []