"""Chat message attachments — upload, classify, and inline into the
triggering HumanMessage.

Uploads land in the same `sandbox_workspace` volume `workspace.py`'s tools
already use (mounted at CORTEX_WORKSPACE here, /workspace in the sandbox
container -- see docker-compose.yml), under uploads/<session_id>/. That's a
deliberate choice: it's a human attaching a file, not the agent deciding to
write one, so it doesn't go through workspace_write's dangerous-tier gate --
that gate exists to stop agent-initiated writes, not user-initiated ones.
Landing in the shared workspace also means the file survives a basic ->
ask/dangerous mode switch mid-conversation with zero migration step: it was
never mode-gated, only the tools that act on it are (workspace_read is
basic-tier and already text-only; workspace_exec is dangerous-tier and can
reach the same path the moment it becomes available).

Pending attachments (uploaded, not yet sent) live in an in-memory dict, not
on disk -- same durability as an unsent draft in any other chat app; losing
them on a process restart is an acceptable trade for not inventing a second
storage format for state that's supposed to be transient anyway.
"""

import base64
import mimetypes
import os
import re
import shlex
import uuid
from pathlib import Path

from cortex.tools.builtin.workspace import run as _workspace_run

_WORKSPACE = Path(os.environ.get("CORTEX_WORKSPACE", "/app/data/workspace"))
_UPLOADS = "uploads"

_IMAGE_EXTS = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
               ".webp": "image/webp", ".gif": "image/gif"}
_TEXT_EXTS = {".txt", ".md", ".csv", ".json", ".yaml", ".yml", ".toml", ".xml",
              ".py", ".js", ".ts", ".jsx", ".tsx", ".html", ".css", ".sh", ".log"}

_MAX_INLINE_CHARS = 8000

# session_id -> list of attachment metadata dicts, in upload order.
_pending: dict[str, list[dict]] = {}


def classify(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext in _IMAGE_EXTS:
        return "image"
    if ext == ".pdf":
        return "pdf"
    if ext in _TEXT_EXTS:
        return "text"
    return "other"


def _safe_name(filename: str) -> str:
    """Strip path components and anything that isn't a reasonable filename
    character -- filename is attacker-controlled (it's whatever the
    uploading browser sends), and _resolve()-style confinement alone
    doesn't stop someone naming a file '../../etc/passwd'."""
    name = Path(filename).name
    name = re.sub(r"[^A-Za-z0-9._-]", "_", name) or "file"
    return name[:200]


def save_upload(session_id: str, filename: str, data: bytes) -> dict:
    """Write an uploaded file into the shared workspace and return its
    metadata. Prefixes with a short uuid to avoid same-name collisions
    within a session without needing to check-then-write."""
    safe = _safe_name(filename)
    uid = uuid.uuid4().hex[:8]
    rel_path = f"{_UPLOADS}/{session_id}/{uid}_{safe}"
    abs_path = _WORKSPACE / rel_path
    abs_path.parent.mkdir(parents=True, exist_ok=True)
    abs_path.write_bytes(data)

    meta = {
        "id": uid,
        "filename": safe,
        "rel_path": rel_path,
        "kind": classify(safe),
        "size": len(data),
    }
    _pending.setdefault(session_id, []).append(meta)
    return meta


def list_pending(session_id: str) -> list[dict]:
    return list(_pending.get(session_id, []))


def remove_pending(session_id: str, attachment_id: str) -> None:
    """Drop a not-yet-sent attachment and delete its file -- no reason to
    leave an orphan on disk for something the user explicitly un-attached
    before sending."""
    items = _pending.get(session_id, [])
    remaining = []
    for m in items:
        if m["id"] == attachment_id:
            try:
                (_WORKSPACE / m["rel_path"]).unlink(missing_ok=True)
            except OSError:
                pass
        else:
            remaining.append(m)
    _pending[session_id] = remaining


def pop_pending(session_id: str) -> list[dict]:
    """Take and clear the pending list -- called once per chat_send so an
    attachment is only ever sent with the message it was attached to."""
    return _pending.pop(session_id, [])


async def _extract_pdf_text(rel_path: str) -> str:
    """Run pdftotext in the sandbox container against the shared workspace
    path. This is a fixed-shape command Cortex itself constructs from an
    already-resolved upload path, not agent-chosen text -- same trust
    category as the upload itself, not a workspace_exec tool call, so it
    runs regardless of session mode."""
    sandbox_path = f"/workspace/{rel_path}"
    result = await _workspace_run({
        "op": "exec",
        "command": f"pdftotext {shlex.quote(sandbox_path)} -",
    })
    if result.get("returncode") != 0:
        return f"[Could not extract text from PDF: {result.get('stderr', 'unknown error')[:200]}]"
    return result.get("stdout", "")


async def build_message_content(text: str, attachments: list[dict], vision: bool) -> str | list[dict]:
    """Build the HumanMessage content for a send -- a plain string when
    there are no attachments (unchanged from before this feature existed),
    or a multimodal content-block list otherwise. Runs in every mode tier
    the same way, because this is message content the human attached, not
    a tool call the agent chose to make -- a basic-mode chat gets full
    image vision and inlined document text with no tool involved at all.
    """
    if not attachments:
        return text

    blocks: list[dict] = []
    if text:
        blocks.append({"type": "text", "text": text})

    for m in attachments:
        abs_path = _WORKSPACE / m["rel_path"]
        if m["kind"] == "image":
            if vision:
                mime = _IMAGE_EXTS.get(Path(m["filename"]).suffix.lower(), "application/octet-stream")
                b64 = base64.b64encode(abs_path.read_bytes()).decode()
                blocks.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}})
            else:
                # Defense in depth -- the composer's model picker already
                # disables image attach for non-vision models, but a paste
                # or drag-drop can bypass a client-side check.
                blocks.append({"type": "text", "text":
                               f"[Attached image '{m['filename']}' could not be shown -- the "
                               f"current model doesn't support vision. It's saved in the workspace "
                               f"at {m['rel_path']} if you need to process it as a file instead.]"})
        elif m["kind"] == "pdf":
            extracted = await _extract_pdf_text(m["rel_path"])
            blocks.append({"type": "text", "text":
                           f"[Contents of {m['filename']}]\n{extracted[:_MAX_INLINE_CHARS]}"})
        elif m["kind"] == "text":
            content = abs_path.read_text(errors="replace")
            blocks.append({"type": "text", "text":
                           f"[Contents of {m['filename']}]\n{content[:_MAX_INLINE_CHARS]}"})
        else:
            blocks.append({"type": "text", "text":
                           f"[Attached file '{m['filename']}' saved to the workspace at "
                           f"{m['rel_path']} -- I can't preview this file type, but workspace tools "
                           f"can read or process it.]"})

    return blocks
