"""In-memory hand-off for render_artifact's payload.

render_artifact()'s return value is what the LLM sees in its own context —
kept to a short acknowledgement, not the full HTML/SVG/markdown body, so a
large artifact doesn't blow up the conversation's token count or get
truncated by the ~500-char cap the generic tool-result SSE display uses.
The full payload lives here, keyed by a short id embedded in that return
value, so the SSE handler (cortex.agent._process_message) can look it up and
render the real cortex.web.components.artifact_card() in its place.
"""

from __future__ import annotations

import time
import uuid

_STORE: dict[str, dict] = {}
_MAX_AGE_SECONDS = 3600


def store(kind: str, content: str, title: str = "") -> str:
    """Store an artifact payload and return its short id.

    The id is embedded in the tool's return value ("ARTIFACT:<id>")
    so the SSE handler can look up the full payload and render it.

    Args:
        kind: "html" | "svg" | "markdown" | "mermaid".
        content: The full artifact content.
        title: Optional label shown above the preview.

    Returns:
        A short hex artifact id (10 chars).
    """
    _prune()
    artifact_id = uuid.uuid4().hex[:10]
    _STORE[artifact_id] = {"kind": kind, "content": content, "title": title, "ts": time.monotonic()}
    return artifact_id


def get(artifact_id: str) -> dict | None:
    """Retrieve a stored artifact by its id.

    Returns None if the id doesn't exist or has been pruned.
    """
    return _STORE.get(artifact_id)


def _prune() -> None:
    """Remove artifacts older than _MAX_AGE_SECONDS to prevent unbounded memory growth."""
    now = time.monotonic()
    stale = [k for k, v in _STORE.items() if now - v["ts"] > _MAX_AGE_SECONDS]
    for k in stale:
        _STORE.pop(k, None)
