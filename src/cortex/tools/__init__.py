"""Tool discovery + execution for the Tools page and API.

Uses the tool_manifest from tools/spec.py for built-in specs, and skill specs
from skills/registry. MCP discovery is async-only so stays here.
"""

from langchain_core.tools import BaseTool


def _tool_to_dict(t: BaseTool, source: str) -> dict:
    return {
        "name": t.name,
        "description": (t.description or "")[:200],
        "permission": getattr(t, "permission", "basic"),
        "_source": source,
    }


def discover() -> list[dict]:
    """Discover all tools as dicts (sync; skips MCP tools if inside a running loop)."""
    from cortex.mode import get_mode
    from cortex.tools.spec import get_builtin_specs, get_builtin_tools
    from cortex.agent.tools import TOOLS
    from cortex.skills.registry import get_skill_specs
    mode = get_mode()
    out: list[dict] = []
    for s in get_builtin_specs(TOOLS, mode):
        out.append({"name": s.name, "description": s.description[:200],
                    "permission": s.permission, "_source": "builtin"})
    for s in get_skill_specs(mode):
        out.append({"name": s.name, "description": s.description[:200],
                    "permission": s.permission, "_source": "skill"})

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


async def discover_async() -> list[dict]:
    """Async discovery (use inside a running event loop)."""
    from cortex.mode import get_mode
    from cortex.tools.spec import get_builtin_specs
    from cortex.agent.tools import TOOLS
    from cortex.skills.registry import get_skill_specs
    mode = get_mode()
    out: list[dict] = []
    for s in get_builtin_specs(TOOLS, mode):
        out.append({"name": s.name, "description": s.description[:200],
                    "permission": s.permission, "_source": "builtin"})
    for s in get_skill_specs(mode):
        out.append({"name": s.name, "description": s.description[:200],
                    "permission": s.permission, "_source": "skill"})
    try:
        from cortex.agent.mcp import load_mcp_tools
        for t in await load_mcp_tools(mode):
            out.append(_tool_to_dict(t, "mcp"))
    except Exception:
        pass
    return out


async def execute(tool_name: str, args: dict) -> dict:
    """Execute a tool by name. Returns the string result."""
    from cortex.mode import get_mode
    from cortex.tools.spec import get_builtin_tools
    from cortex.agent.tools import TOOLS
    from cortex.skills.registry import get_skill_tools
    mode = get_mode()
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
