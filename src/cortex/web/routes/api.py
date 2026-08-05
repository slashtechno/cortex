"""API routes — programmatic chat and tool execution endpoints."""

from fastapi import Request
from fastapi.responses import JSONResponse

from cortex.tools import discover_async, execute as execute_tool
from cortex.web.routes.deps import get_agent


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.post("/api/chat")
    async def api_chat(request: Request):
        """Programmatic chat endpoint — send a message and get a response.

        Accepts JSON body with "text" (required), "mode" (optional, default
        "basic"), and "user" (optional, default "api"). Returns the agent's
        full response dict (not SSE-streamed).
        """
        body = await request.json()
        return await get_agent()._process_message({
            "user": body.get("user", "api"),
            "text": body.get("text", ""),
            "mode": body.get("mode", "basic"),
        })

    @r.get("/api/tools")
    async def api_tools():
        """List all available tools (built-in, skills, MCP) as JSON."""
        return await discover_async()

    @r.post("/api/tools/{tool_name}/execute")
    async def api_tool_execute(tool_name: str, request: Request):
        """Execute a tool by name with the given arguments.

        Accepts JSON body with tool arguments as key-value pairs.
        Returns {"result": str} on success or {"error": str} on failure.
        """
        body = {}
        if await request.body():
            body = await request.json()
        return await execute_tool(tool_name, body)

    return r


router = make_router()
