"""Tiny, dependency-free helpers shared between cortex.skills.registry
(reads active/, runs in the cortex container) and cortex.kernel_service
(writes active/, runs in the kernel container).

Split out so kernel_service doesn't need to import cortex.skills.registry
itself, which pulls in cortex.agent.tools and its much heavier dependency
chain (langchain, etc.) just to reuse two one-line functions — and so the
sha256/slugify logic that both sides must agree on byte-for-byte lives in
exactly one place, not hand-duplicated.
"""

from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9_]+", "_", (name or "").lower()).strip("_")
    return slug or "skill"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()
