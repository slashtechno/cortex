"""Aggregates chat's sub-routers, mirroring web/routes/__init__.py's own pattern."""

from fastapi import APIRouter

from cortex.web.routes.chat.page import router as page_router
from cortex.web.routes.chat.send import router as send_router
from cortex.web.routes.chat.approvals import router as approvals_router

router = APIRouter()
for sub in (page_router, send_router, approvals_router):
    router.include_router(sub)
