"""Persistent artifact store for render_artifact and browser_screenshot payloads.

render_artifact()'s return value is what the LLM sees in its own context —
kept to a short acknowledgement, not the full HTML/SVG/markdown body, so a
large artifact doesn't blow up the conversation's token count or get
truncated by the ~500-char cap the generic tool-result SSE display uses.
The full payload lives here, keyed by a short id embedded in that return
value, so the SSE handler (cortex.agent._process_message) can look it up and
render the real cortex.web.components.artifact_card() in its place.

Artifacts are persisted to disk under CORTEX_DATA_DIR/artifacts/ so they
survive restarts and multi-day gaps — critical for long-running autonomous
workloads where a screenshot taken on day 1 must still render on day 3.
"""

from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path

# Data directory — same pattern as memory/ and skills/
_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data")) / "artifacts"
_MAX_AGE_SECONDS = 86400 * 7  # 7 days — multi-day workloads need this

# In-memory cache (fast path, survives within a process lifetime)
_STORE: dict[str, dict] = {}


def _ensure_dir() -> None:
    _DATA_DIR.mkdir(parents=True, exist_ok=True)


def _disk_path(artifact_id: str) -> Path:
    return _DATA_DIR / f"{artifact_id}.json"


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
    payload = {"kind": kind, "content": content, "title": title, "ts": time.time()}
    _STORE[artifact_id] = payload
    # Persist to disk so it survives restarts
    try:
        _ensure_dir()
        _disk_path(artifact_id).write_text(json.dumps(payload))
    except Exception:
        pass  # best-effort; in-memory still works for this session
    return artifact_id


def get(artifact_id: str) -> dict | None:
    """Retrieve a stored artifact by its id.

    Checks in-memory cache first, then disk. Returns None if the id
    doesn't exist or has been pruned.
    """
    # Fast path: in-memory
    cached = _STORE.get(artifact_id)
    if cached is not None:
        return cached
    # Slow path: disk
    try:
        path = _disk_path(artifact_id)
        if path.exists():
            payload = json.loads(path.read_text())
            # Re-populate in-memory cache
            _STORE[artifact_id] = payload
            return payload
    except Exception:
        pass
    return None


def _prune() -> None:
    """Remove artifacts older than _MAX_AGE_SECONDS from both caches."""
    now = time.time()
    # Prune in-memory
    stale = [k for k, v in list(_STORE.items()) if now - v.get("ts", 0) > _MAX_AGE_SECONDS]
    for k in stale:
        _STORE.pop(k, None)
    # Prune disk
    try:
        _ensure_dir()
        for f in _DATA_DIR.iterdir():
            if f.suffix == ".json":
                try:
                    data = json.loads(f.read_text())
                    if now - data.get("ts", 0) > _MAX_AGE_SECONDS:
                        f.unlink()
                except Exception:
                    pass
    except Exception:
        pass
