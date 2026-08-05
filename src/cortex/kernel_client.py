"""HTTP client for the kernel service's admin API (vault + skill approval).

Kernel custodies everything that must stay outside the agent's control: the
vault password, and write-authority over data/skills/active/. cortex mounts
active/ read-only and never holds the vault password (see
cortex.vault / cortex.skills.registry) — so even a fully agent-controlled
workspace_exec (Cowork Full's whole point: the agent gets the run of its own
container) cannot forge a skill approval or read a secret it wasn't
authorized for. See ARCHITECTURE.md's "Trust boundary: cortex vs kernel"
section for the full reasoning.

Mutating admin calls (vault set/delete, skill approve/reject/deactivate)
require a bootstrap token. That token is generated fresh in this process's
memory the moment this module is imported (i.e. before uvicorn has bound a
socket, long before the agent could possibly run a tool) and handed to
kernel exactly once via register(), called from main.py's lifespan startup
before any request is served. Kernel refuses every registration after the
first.

The token is never written to disk or an environment variable, so
workspace_exec's subprocess — which inherits this container's env vars and
filesystem, not this specific process's memory — has no way to read or
forge it: reading another process's memory needs CAP_SYS_PTRACE, which
Docker containers don't get by default (and docker-compose.yml must not add
it or run cortex as --privileged, or this whole boundary collapses).
"""

from __future__ import annotations

import os
import secrets

import httpx

KERNEL_ADMIN_URL = os.environ.get("KERNEL_ADMIN_URL", "http://kernel:8103")

_ADMIN_TOKEN = secrets.token_hex(32)
_registered = False


async def register() -> None:
    """Register this process's admin token with kernel.

    Must be called exactly once, from main.py's lifespan startup, before
    uvicorn starts serving requests. Kernel refuses every registration
    after the first.
    """
    global _registered
    if _registered:
        return
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.post(f"{KERNEL_ADMIN_URL}/register-admin-token", json={"token": _ADMIN_TOKEN})
        resp.raise_for_status()
    _registered = True


def _headers() -> dict:
    return {"Authorization": f"Bearer {_ADMIN_TOKEN}"}


def admin_headers() -> dict:
    """Public accessor for other cortex-side modules (cortex.vault, web routes)
    that need to authenticate their own kernel calls but don't otherwise import
    this module's admin-only helpers.

    Returns:
        dict with Authorization: Bearer <token> header.
    """
    return _headers()


async def _post(path: str, payload: dict | None = None) -> dict:
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.post(f"{KERNEL_ADMIN_URL}{path}", json=payload or {}, headers=_headers())
        resp.raise_for_status()
        return resp.json()


async def _get(path: str, params: dict | None = None) -> dict:
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.get(f"{KERNEL_ADMIN_URL}{path}", params=params or {}, headers=_headers())
        resp.raise_for_status()
        return resp.json()


# ── Vault admin (Settings UI). Tool secret fetches go through cortex.vault
# instead, which calls GET /vault?name=&skill=... directly with admin_headers()
# — that route requires the admin token too, plus per-caller declared-secret
# authorization; see kernel_service/app.py. ──

async def vault_list() -> list[str]:
    """List all vault secret names (admin-only)."""
    return (await _get("/vault/list"))["names"]


async def vault_set(name: str, value: str) -> None:
    """Set a vault secret (admin-only)."""
    await _post("/vault/set", {"name": name, "value": value})


async def vault_delete(name: str) -> bool:
    """Delete a vault secret (admin-only). Returns True if found."""
    return bool((await _post("/vault/delete", {"name": name})).get("deleted"))


async def vault_reveal(name: str) -> str | None:
    """Reveal a vault secret value (admin-only). Returns None if not found."""
    return (await _get("/vault/reveal", {"name": name})).get("value")


# ── Skill approval admin ────────────────────────────────────────────────────

async def skill_approve(proposal_id: str, approver: str) -> dict:
    """Approve a pending skill proposal via kernel's admin API."""
    return await _post("/skills/approve", {"proposalId": proposal_id, "approver": approver})


async def skill_reject(proposal_id: str, reason: str, approver: str) -> dict:
    """Reject a pending skill proposal via kernel's admin API."""
    return await _post("/skills/reject", {"proposalId": proposal_id, "reason": reason, "approver": approver})


async def skill_deactivate(name: str) -> dict:
    """Deactivate an active skill via kernel's admin API."""
    return await _post("/skills/deactivate", {"name": name})
