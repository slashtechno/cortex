"""Vault secret access for tool code — a thin async client to kernel's
tool-facing vault endpoint.

The vault password and the AES-256-GCM decrypt logic live only in kernel now
(cortex.kernel_service.vault_crypto, a separate container) — this module
(and the whole cortex container) never holds the password or the plaintext
vault file. That matters because
workspace_exec gives the agent a full shell in this container: if the
password lived here, `workspace_exec("env")` would leak it and every secret,
declared or not, would be readable by any tool call. See ARCHITECTURE.md's
"Trust boundary: cortex vs kernel" section.

GET /vault?name=X&skill=Y (used here) is intentionally unauthenticated by
session — it's the tool-facing path, called at high frequency from inside
tool functions — but kernel authorizes it by checking that skill Y's own
manifest (which only kernel ever writes) declared secret X in
requires.secrets. No skill context -> denied by default. This is different
from the *admin* vault endpoints (list/set/delete/reveal, used by the
Settings UI), which require the bootstrap admin token — see kernel_client.py.
"""

from __future__ import annotations

import os

import httpx

KERNEL_URL = os.environ.get("VAULT_API_URL", "http://kernel:8103")


async def get_secret(name: str, skill: str = "", mcp: str = "", builtin: str = "") -> str | None:
    """Fetch a secret by name, scoped to the calling skill, MCP server, or
    built-in tool.

    Exactly one of `skill` (an active, kernel-approved skill name), `mcp`
    (a configured MCP server name), or `builtin` (a kernel-hardcoded
    built-in tool name — these ship in the image, not agent-writable at
    runtime, so kernel trusts a fixed allowlist instead of reading a file)
    should be set. Kernel authorizes accordingly; none set -> denied.

    Deliberately has no environment-variable fallback: a vault miss is a
    miss. A fallback to os.environ.get(name) would let any tool call read
    container env vars (including, previously, the vault password itself)
    just by asking for that name — found and removed as part of the
    kernel trust-boundary work.
    """
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{KERNEL_URL}/vault",
                                     params={"name": name, "skill": skill, "mcp": mcp, "builtin": builtin})
            if resp.status_code == 200:
                return resp.json().get("value")
    except Exception:
        pass
    return None


async def exists(name: str) -> bool:
    """Whether a secret is set, without needing caller authorization to read
    its value — used by the vault_request "ask for a secret" flow, which
    isn't reading on behalf of any particular skill, just checking whether
    there's anything left to ask for. Only leaks a boolean, not the value."""
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{KERNEL_URL}/vault/exists", params={"name": name})
            if resp.status_code == 200:
                return bool(resp.json().get("exists"))
    except Exception:
        pass
    return False
