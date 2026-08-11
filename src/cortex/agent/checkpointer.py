"""JsonCheckpointer — a BaseCheckpointSaver that persists to JSON files.

One file per thread_id, stored under <data_dir>/checkpoints/<thread_id>.json.
Each file holds the full ordered list of checkpoints for that thread, plus a
map of pending writes keyed by (checkpoint_id, task_id).

LangGraph manages all memory/threads; we just provide JSON-file storage so the
app stays single-container, no DB required.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Iterator, Sequence

from langgraph.checkpoint.base import (
    BaseCheckpointSaver,
    ChannelVersions,
    Checkpoint,
    CheckpointMetadata,
    CheckpointTuple,
)
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer


_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_CHECKPOINT_DIR = _DATA_DIR / "checkpoints"


def _thread_path(thread_id: str) -> Path:
    """Return the JSON file path for a thread's checkpoints.

    Sanitizes thread_id to a safe filename (alphanumeric, dash, underscore)
    to prevent path traversal or filesystem injection.
    """
    _CHECKPOINT_DIR.mkdir(parents=True, exist_ok=True)
    # sanitize thread_id to a safe filename
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in thread_id)
    return _CHECKPOINT_DIR / f"{safe}.json"


def _load_thread(thread_id: str) -> dict:
    """Load a thread's checkpoint file from disk.

    Returns {"checkpoints": [...], "writes": {...}} — an empty structure
    if the file doesn't exist or is corrupt.
    """
    path = _thread_path(thread_id)
    if path.exists():
        try:
            return json.loads(path.read_text())
        except (json.JSONDecodeError, OSError):
            pass
    return {"checkpoints": [], "writes": {}}


def _save_thread(thread_id: str, data: dict) -> None:
    """Persist a thread's checkpoint data to its JSON file."""
    path = _thread_path(thread_id)
    path.write_text(json.dumps(data, indent=2))


class JsonCheckpointer(BaseCheckpointSaver):
    """Checkpoint saver that writes to JSON files per thread.

    Each thread is one file containing an ordered list of checkpoint records and
    a pending-writes map. Checkpoints are stored as JsonPlusSerializer dumps so
    LangChain message objects round-trip correctly.
    """

    def __init__(self) -> None:
        super().__init__(serde=JsonPlusSerializer())
        self._lock = asyncio.Lock()

    # ── helpers ────────────────────────────────────────────────────────────

    def _ns(self, config) -> str:
        """Extract the checkpoint namespace from a config dict."""
        return config["configurable"].get("checkpoint_ns", "")

    def _encode_typed(self, obj) -> list:
        """Serialize an object to a JSON-safe [type_str, data] pair.

        Binary data is base64-encoded with a 'b64:' prefix so it survives
        JSON serialization without corruption.
        """
        type_str, data = self.serde.dumps_typed(obj)
        if isinstance(data, bytes):
            return [type_str, "b64:" + base64.b64encode(data).decode()]
        return [type_str, data]

    def _decode_typed(self, encoded) -> Any:
        """Deserialize a [type_str, data] pair back to the original object.

        Inverse of _encode_typed. Handles the 'b64:' prefix for binary data.
        """
        type_str, data = encoded
        if isinstance(data, str) and data.startswith("b64:"):
            data = base64.b64decode(data[4:])
        return self.serde.loads_typed((type_str, data))

    def _record(self, checkpoint: Checkpoint, metadata: CheckpointMetadata,
                parent_config: dict | None, pending_writes: list | None) -> dict:
        """Build a serializable checkpoint record dict."""
        return {
            "checkpoint": self._encode_typed(checkpoint),
            "metadata": self._encode_typed(metadata),
            "parent_config": parent_config,
            "pending_writes": pending_writes or [],
        }

    def _to_tuple(self, thread_id: str, ns: str, rec: dict, writes: dict | None = None) -> CheckpointTuple:
        """Deserialize a stored record back into a CheckpointTuple.

        `writes` is the thread file's top-level "writes" map (keyed
        "<checkpoint_id>:<task_id>"), NOT `rec["pending_writes"]` -- put()
        always records that field as [] and put_writes() persists writes
        into the separate top-level map instead (see put_writes' docstring),
        so pending_writes must be reconstructed from there. Before this,
        get_tuple() only ever read the always-empty rec field, so a paused
        run's pending tool writes (e.g. langgraph interrupt() state) never
        came back on reload -- this is what actually surfaces them.
        """
        checkpoint = self._decode_typed(rec["checkpoint"])
        metadata = self._decode_typed(rec["metadata"])
        cid = checkpoint["id"]
        pending_writes = []
        prefix = f"{cid}:"
        for key, entries in (writes or {}).items():
            if not key.startswith(prefix):
                continue
            task_id = key[len(prefix):]
            for channel, encoded in entries:
                pending_writes.append((task_id, channel, self._decode_typed(encoded)))
        return CheckpointTuple(
            config={
                "configurable": {
                    "thread_id": thread_id,
                    "checkpoint_ns": ns,
                    "checkpoint_id": cid,
                }
            },
            checkpoint=checkpoint,
            metadata=metadata,
            parent_config=rec.get("parent_config"),
            pending_writes=pending_writes,
        )

    # ── sync API ────────────────────────────────────────────────────────────

    def put(self, config, checkpoint, metadata, new_versions) -> dict:
        """Persist a checkpoint to the thread's JSON file.

        Replaces an existing checkpoint with the same id (for idempotency)
        or appends a new one. Ensures a created_at timestamp is recorded
        so the UI can show per-message times when reloading a thread.
        """
        thread_id = config["configurable"]["thread_id"]
        ns = self._ns(config)
        cid = checkpoint["id"]
        # Ensure a creation timestamp is recorded for this step so the UI can show
        # per-message times when reloading a thread.
        if not (metadata or {}).get("created_at"):
            metadata = {**metadata, "created_at": datetime.now(timezone.utc).isoformat()}
        data = _load_thread(thread_id)
        # replace existing checkpoint with same id, else append
        rec = self._record(checkpoint, metadata, config.get("configurable", {}).get("checkpoint_id"), [])
        checkpoints = [c for c in data["checkpoints"] if c.get("id") != cid]
        rec["id"] = cid
        checkpoints.append(rec)
        # keep ordered by insertion (latest last)
        data["checkpoints"] = checkpoints
        _save_thread(thread_id, data)
        return {
            "configurable": {
                "thread_id": thread_id,
                "checkpoint_ns": ns,
                "checkpoint_id": cid,
            }
        }

    def get_tuple(self, config) -> CheckpointTuple | None:
        """Retrieve a specific checkpoint (by id) or the latest one for a thread.

        Returns None if the thread has no checkpoints.
        """
        thread_id = config["configurable"]["thread_id"]
        ns = self._ns(config)
        cid = config["configurable"].get("checkpoint_id")
        data = _load_thread(thread_id)
        checkpoints = data.get("checkpoints", [])
        if not checkpoints:
            return None
        writes = data.get("writes", {})
        if cid:
            for rec in checkpoints:
                if rec.get("id") == cid:
                    return self._to_tuple(thread_id, ns, rec, writes)
            return None
        # latest
        rec = checkpoints[-1]
        return self._to_tuple(thread_id, ns, rec, writes)

    def list(self, config=None, *, filter=None, before=None, limit=None) -> Iterator[CheckpointTuple]:
        """Iterate over checkpoints, newest first.

        If config has no thread_id, lists across all threads (sorted by
        file mtime). Otherwise lists checkpoints for the given thread.
        """
        if config is None:
            return
        thread_id = config["configurable"].get("thread_id")
        if thread_id is None:
            # list across all threads
            files = sorted(_CHECKPOINT_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
            for path in files:
                tid = path.stem
                data = _load_thread(tid)
                for rec in reversed(data.get("checkpoints", [])):
                    yield self._to_tuple(tid, self._ns(config), rec)
            return
        ns = self._ns(config)
        data = _load_thread(thread_id)
        checkpoints = list(reversed(data.get("checkpoints", [])))
        count = 0
        for rec in checkpoints:
            if limit is not None and count >= limit:
                break
            yield self._to_tuple(thread_id, ns, rec)
            count += 1

    def put_writes(self, config, writes: Sequence[tuple[str, Any]], task_id: str, task_path: str = "") -> None:
        """Persist pending writes (tool results) for a checkpoint+task.

        Writes are keyed by (checkpoint_id, task_id) so concurrent tasks
        within one step don't collide.
        """
        thread_id = config["configurable"]["thread_id"]
        cid = config["configurable"].get("checkpoint_id")
        data = _load_thread(thread_id)
        key = f"{cid}:{task_id}"
        existing = data.setdefault("writes", {}).get(key, [])
        for channel, value in writes:
            existing.append([channel, self._encode_typed(value)])
        data["writes"][key] = existing
        _save_thread(thread_id, data)

    # ── async API (delegates to sync under a lock) ──────────────────────────

    async def aget_tuple(self, config) -> CheckpointTuple | None:
        async with self._lock:
            return self.get_tuple(config)

    async def alist(self, config=None, *, filter=None, before=None, limit=None) -> AsyncIterator[CheckpointTuple]:
        # materialize under lock, then yield
        async with self._lock:
            items = list(self.list(config, filter=filter, before=before, limit=limit))
        for item in items:
            yield item

    async def aput(self, config, checkpoint, metadata, new_versions) -> dict:
        async with self._lock:
            return self.put(config, checkpoint, metadata, new_versions)

    async def aput_writes(self, config, writes: Sequence[tuple[str, Any]], task_id: str, task_path: str = "") -> None:
        async with self._lock:
            self.put_writes(config, writes, task_id, task_path)

    # ── thread management ───────────────────────────────────────────────────

    def delete_thread(self, thread_id: str) -> None:
        """Delete a thread's checkpoint file from disk."""
        path = _thread_path(thread_id)
        if path.exists():
            path.unlink()

    async def adelete_thread(self, thread_id: str) -> None:
        """Async version of delete_thread (delegates to sync)."""
        self.delete_thread(thread_id)