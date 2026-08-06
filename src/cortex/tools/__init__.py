"""Tool discovery + execution for the Tools page and API.

Uses the tool_manifest from tools/spec.py for built-in specs, and skill specs
from skills/registry. MCP discovery is async-only so stays here.
"""

from langchain_core.tools import BaseTool


def _tool_to_dict(t: BaseTool, source: str) -> dict:
    """Serialize a LangChain BaseTool to a plain dict for the UI.

    Args:
        t: A LangChain tool instance.
        source: One of "builtin", "skill", or "mcp".

    Returns:
        Dict with name, description, safe, and source.
    """
    return {
        "name": t.name,
        "description": (t.description or "")[:200],
        # MCP tools have no ToolSpec -- agent.mcp.load_mcp_tools stamps the
        # computed safe/unsafe classification onto tool.metadata itself.
        "safe": (t.metadata or {}).get("cortex_safe", False),
        "_source": source,
    }


def discover(session_id: str = "default") -> list[dict]:
    """Discover all tools as dicts (sync; skips MCP tools if inside a running loop).

    Returns a flat list of tool dicts from built-ins, skills, and (if not
    inside an active event loop) MCP servers. Each dict has name, description,
    safe, and _source fields for the /tools page.

    Args:
        session_id: The session to discover tools for (determines mode).
    """
    from cortex.mode import get_mode
    from cortex.tools.spec import get_builtin_specs, get_builtin_tools
    from cortex.agent.tools import TOOLS
    from cortex.skills.registry import get_skill_specs
    mode = get_mode(session_id)
    out: list[dict] = []
    for s in get_builtin_specs(TOOLS, mode):
        out.append({"name": s.name, "description": s.description[:200],
                    "safe": s.capability is None, "_source": "builtin"})
    for s in get_skill_specs(mode):
        out.append({"name": s.name, "description": s.description[:200],
                    "safe": s.capability is None, "_source": "skill"})

    # MCP tools (best-effort; async load in a sync context)
    try:
        import asyncio
        try:
            asyncio.get_running_loop()
            in_loop = True
        except RuntimeError:
            in_loop = False
        if not in_loop:
            from cortex.agent.mcp import load_mcp_tools
            for t in asyncio.run(load_mcp_tools(mode)):
                out.append(_tool_to_dict(t, "mcp"))
    except Exception:
        pass
    return out


async def discover_async(session_id: str = "default") -> list[dict]:
    """Async discovery (use inside a running event loop).

    Same as discover() but safe to call from async contexts where MCP
    tools can be loaded without blocking the event loop.

    Args:
        session_id: The session to discover tools for (determines mode).
    """
    from cortex.mode import get_mode
    from cortex.tools.spec import get_builtin_specs
    from cortex.agent.tools import TOOLS
    from cortex.skills.registry import get_skill_specs
    mode = get_mode(session_id)
    out: list[dict] = []
    for s in get_builtin_specs(TOOLS, mode):
        out.append({"name": s.name, "description": s.description[:200],
                    "safe": s.capability is None, "_source": "builtin"})
    for s in get_skill_specs(mode):
        out.append({"name": s.name, "description": s.description[:200],
                    "safe": s.capability is None, "_source": "skill"})
    try:
        from cortex.agent.mcp import load_mcp_tools
        for t in await load_mcp_tools(mode):
            out.append(_tool_to_dict(t, "mcp"))
    except Exception:
        pass
    return out


async def execute(tool_name: str, args: dict, session_id: str = "default") -> dict:
    """Execute a tool by name and return its result.

    Searches built-in tools, skill tools, and MCP tools (in that order)
    for the first match. Returns {"result": str} on success or
    {"error": str} if the tool is not found or execution fails.

    Args:
        tool_name: The name of the tool to execute.
        args: Dict of keyword arguments to pass to the tool.
        session_id: The session context (determines mode filtering).
    """
    from cortex.mode import get_mode
    from cortex.tools.spec import get_builtin_tools
    from cortex.agent.tools import TOOLS
    from cortex.skills.registry import get_skill_tools
    mode = get_mode(session_id)
    for t in get_builtin_tools(TOOLS, mode) + get_skill_tools(mode):
        if t.name == tool_name:
            result = await t.ainvoke(args)
            return {"result": str(result)}
    try:
        from cortex.agent.mcp import load_mcp_tools
        for t in await load_mcp_tools(mode):
            if t.name == tool_name:
                result = await t.ainvoke(args)
                return {"result": str(result)}
    except Exception as e:
        return {"error": str(e)}
    return {"error": f"Tool not found: {tool_name}"}
