"""Human take-control lock for the shared browser panel.

While a human holds the lock for a session, the agent's own browser_* tool
calls are refused (with a message telling it to wait) rather than racing the
human for control of the same browser context — this is what makes the
browser "supervised" rather than just "visible."
"""

_HELD: dict[str, bool] = {}


def take(session_id: str) -> None:
    """Mark the browser as human-controlled for this session.

    While held, the agent's browser_* tools will be refused.
    """
    _HELD[session_id] = True


def release(session_id: str) -> None:
    """Return control to the agent for this session."""
    _HELD.pop(session_id, None)


def is_held(session_id: str) -> bool:
    """Return True if a human currently holds the browser lock for this session."""
    return _HELD.get(session_id, False)
