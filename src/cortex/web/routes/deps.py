"""Shared FastAPI dependencies — used across all route modules."""

from fastapi import Request, HTTPException, Depends

from cortex.auth import verify_token


async def get_user(request: Request) -> str | None:
    """Extract the authenticated user from the request's JWT cookie.

    Returns "user" if a valid token cookie is present, None otherwise.
    Used as a FastAPI dependency — routes that need optional auth call
    this directly; routes that require auth use require_user().
    """
    token = request.cookies.get("token")
    if token and verify_token(token):
        return "user"
    return None


async def require_user(user: str | None = Depends(get_user)) -> str:
    """FastAPI dependency: require an authenticated user.

    Raises HTTPException(303) to redirect to /login if no valid session.
    """
    if not user:
        raise HTTPException(status_code=303)
    return user


_agent_loop = None


def get_agent():
    """Lazily created singleton agent — used by chat routes and the API.

    Returns the same AgentLoop instance across all callers so background
    tasks and chat messages share one event loop and wake mechanism.
    """
    global _agent_loop
    if _agent_loop is None:
        from cortex.agent import AgentLoop
        _agent_loop = AgentLoop()
    return _agent_loop
