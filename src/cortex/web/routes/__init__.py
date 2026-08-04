"""Route modules — each file is one logical page or concern."""

from fastapi import APIRouter

from cortex.web.routes.auth import router as auth_router
from cortex.web.routes.chat import router as chat_router
from cortex.web.routes.browser import router as browser_router
from cortex.web.routes.skills import router as skills_router
from cortex.web.routes.memory import router as memory_router
from cortex.web.routes.schedule import router as schedule_router
from cortex.web.routes.mcp import router as mcp_router
from cortex.web.routes.settings import router as settings_router
from cortex.web.routes.tools_page import router as tools_router
from cortex.web.routes.api import router as api_router

# Combined router for main.py to include
router = APIRouter()
for sub in (auth_router, chat_router, browser_router, skills_router,
            memory_router, schedule_router, mcp_router, settings_router, tools_router,
            api_router):
    router.include_router(sub)
