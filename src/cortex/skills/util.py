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
    """Return the hex SHA-256 digest of a string.

    Used for hash-pinning skill files at approval time. Both cortex and
    kernel must compute the same digest, so this lives in a shared module
    rather than being duplicated.

    Args:
        text: The string content to hash.

    Returns:
        Hex-encoded SHA-256 digest.
    """
    return hashlib.sha256(text.encode()).hexdigest()


def slugify(name: str) -> str:
    """Convert a skill name to a safe filesystem slug.

    Lowercases, replaces non-alphanumeric runs with '_', and strips
    leading/trailing underscores. Falls back to "skill" if the result
    would be empty.

    Args:
        name: The skill name to slugify.

    Returns:
        A filesystem-safe slug string.
    """
    slug = re.sub(r"[^a-z0-9_]+", "_", (name or "").lower()).strip("_")
    return slug or "skill"


def now_iso() -> str:
    """Return the current UTC time as an ISO 8601 string.

    Used for timestamps in proposal metadata, approval records, and
    history snapshots. Both cortex and kernel call this, so it's shared
    to guarantee consistent formatting.

    Returns:
        Current UTC datetime in ISO 8601 format.
    """
    return datetime.now(timezone.utc).isoformat()
