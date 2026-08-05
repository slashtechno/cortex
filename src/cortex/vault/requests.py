"""Pending secret requests — the agent asks, a human fulfills via /settings.

The agent can never write to the vault directly (secrets are human-only by
design — see cortex.vault's docstring). When a skill needs a secret that
isn't set yet, the agent calls the vault_request tool, which queues an entry
here; the chat UI polls list_pending() and shows a banner (mirroring the
existing domain-approval banner in web/__init__.py) linking to /settings.

Flow:
1. Agent calls vault_request("RESEND_API_KEY", reason="...")
2. add_request() writes to vault_requests.json
3. Chat UI polls /chat/vault-pending, shows banner with "Add in Settings" link
4. Human adds the secret in Settings → vault banner auto-clears on next poll
5. Agent's next turn can fetch the secret via cortex.vault.get_secret()
"""

from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path

from cortex.vault import exists as secret_exists

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_PATH = _DATA_DIR / "vault_requests.json"


def _load() -> list[dict]:
    """Load pending vault requests from disk.

    Returns:
        List of request dicts, or an empty list if the file doesn't exist
        or is corrupt.
    """
    if not _PATH.exists():
        return []
    try:
        return json.loads(_PATH.read_text())
    except Exception:
        return []


def _save(requests: list[dict]) -> None:
    """Persist vault requests to disk.

    Args:
        requests: List of request dicts to save.
    """
    _PATH.parent.mkdir(parents=True, exist_ok=True)
    _PATH.write_text(json.dumps(requests, indent=2))


async def add_request(name: str, reason: str = "") -> str:
    """Queue a request for a secret. Returns the request id, or "" if the
    secret is already set (nothing to ask for)."""
    if await secret_exists(name):
        return ""
    requests = _load()
    for r in requests:
        if r["name"] == name and r["status"] == "pending":
            return r["id"]
    req_id = uuid.uuid4().hex[:12]
    requests.append({
        "id": req_id,
        "name": name,
        "reason": reason,
        "status": "pending",
        "requested_at": time.time(),
    })
    _save(requests)
    return req_id


async def list_pending() -> list[dict]:
    """Return pending vault requests, auto-clearing fulfilled ones.

    Checks each pending request's secret against the vault. If the secret
    has since been set (by the human in Settings), the request is marked
    as fulfilled and won't appear in future polls.

    Returns:
        List of still-pending request dicts.
    """
    requests = _load()
    changed = False
    still_pending = []
    for r in requests:
        if r["status"] == "pending":
            if await secret_exists(r["name"]):
                r["status"] = "fulfilled"
                changed = True
            else:
                still_pending.append(r)
    if changed:
        _save(requests)
    return still_pending


def dismiss(req_id: str) -> None:
    """Dismiss a vault request without fulfilling it.

    Called when the user clicks "Dismiss" on the vault banner. The request
    is marked as dismissed rather than removed, so it won't reappear on
    the next poll.

    Args:
        req_id: The request ID to dismiss.
    """
    requests = _load()
    for r in requests:
        if r["id"] == req_id:
            r["status"] = "dismissed"
    _save(requests)
