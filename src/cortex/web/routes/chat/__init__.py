"""Chat routes — main conversation page, send, SSE stream, mode toggle.

Split into page.py (session lifecycle)/send.py (send/stream/steer/stop)/
approvals.py (capability/domain banners) + partials.py (pure HTML helpers),
Phase 2 of the maintainability refactor — see
claude-plans/vectorized-purring-turtle.md. This re-export keeps
`from cortex.web.routes.chat import router` (routes/__init__.py) unchanged.
"""

from cortex.web.routes.chat.router import router

__all__ = ["router"]
