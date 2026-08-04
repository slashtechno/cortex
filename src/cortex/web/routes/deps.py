"""Shared FastAPI dependencies — used across all route modules."""

from fastapi import Request, HTTPException, Depends

from cortex.auth import verify_token


async def get_user(request: Request) -> str | None:
    token = request.cookies.get("token")
    if token and verify_token(token):
        return "user"
    return None


async def require_user(user: str | None = Depends(get_user)) -> str:
    if not user:
        raise HTTPException(status_code=303)
    return user


_agent_loop = None


def get_agent():
    """Lazily created singleton agent — used by chat routes and the API."""
    global _agent_loop
    if _agent_loop is None:
        from cortex.agent import AgentLoop
        _agent_loop = AgentLoop()
    return _agent_loop
