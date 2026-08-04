"""Tool discovery + execution shim for the Tools page and API.

Converts LangChain @tool objects (built-ins + MCP) into the dict shape the
Tools page expects, and executes a tool by name for the API endpoint.

Imports from cortex.agent are done lazily inside functions to avoid a
circular import (cortex.agent.tools imports the builtin tool implementations
from cortex.tools.builtin, which would re-trigger this package's init).
"""

from langchain_core.tools import BaseTool


def _tool_to_dict(t: BaseTool, source: str, permission: str) -> dict:
    return {
        "name": t.name,
        "description": (t.description or "")[:200],
        "permission": permission,
        "_source": source,
    }


def discover() -> list[dict]:
    """Discover all tools as dicts (sync; skips MCP tools if inside a running loop)."""
    from cortex.mode import get_mode
    from cortex.agent.tools import get_builtin_specs
    from cortex.skills.registry import get_skill_specs
    mode = get_mode()
    out: list[dict] = []
    for s in get_builtin_specs(mode):
        out.append({
            "name": s.name,
            "description": s.description[:200],
            "permission": s.permission,
            "_source": "builtin",
        })
    for s in get_skill_specs(mode):
        out.append({
            "name": s.name,
            "description": s.description[:200],
            "permission": s.permission,
            "_source": "skill",
        })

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
            for t in asyncio.run(load_mcp_tools()):
                out.append(_tool_to_dict(t, "mcp", "chat"))
    except Exception:
        pass
    return out


async def discover_async() -> list[dict]:
    """Async discovery (use inside a running event loop)."""
    from cortex.mode import get_mode
    from cortex.agent.tools import get_builtin_specs
    from cortex.skills.registry import get_skill_specs
    mode = get_mode()
    out: list[dict] = []
    for s in get_builtin_specs(mode):
        out.append({
            "name": s.name,
            "description": s.description[:200],
            "permission": s.permission,
            "_source": "builtin",
        })
    for s in get_skill_specs(mode):
        out.append({
            "name": s.name,
            "description": s.description[:200],
            "permission": s.permission,
            "_source": "skill",
        })
    try:
        from cortex.agent.mcp import load_mcp_tools
        for t in await load_mcp_tools():
            out.append(_tool_to_dict(t, "mcp", "chat"))
    except Exception:
        pass
    return out


async def execute(tool_name: str, args: dict) -> dict:
    """Execute a tool by name. Returns the string result."""
    from cortex.mode import get_mode
    from cortex.agent.tools import get_builtin_tools
    from cortex.skills.registry import get_skill_tools
    mode = get_mode()
    for t in get_builtin_tools(mode) + get_skill_tools(mode):
        if t.name == tool_name:
            result = await t.ainvoke(args)
            return {"result": str(result)}
    try:
        from cortex.agent.mcp import load_mcp_tools
        for t in await load_mcp_tools():
            if t.name == tool_name:
                result = await t.ainvoke(args)
                return {"result": str(result)}
    except Exception as e:
        return {"error": str(e)}
    return {"error": f"Tool not found: {tool_name}"}