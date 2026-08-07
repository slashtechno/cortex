"""Kernel's JSON admin/vault/skills API (port 8103). See
kernel_service/__init__.py and ARCHITECTURE.md's "Trust boundary: cortex vs
kernel" section for what this is and why it's a separate service.

Every route that mutates state or returns a secret value requires the same
Bearer token, registered exactly once via /register-admin-token -- see
cortex.kernel_client's docstring for why only cortex's own process can ever
hold it (a workspace_exec shell can't). Tool-facing GET /vault additionally
checks _secret_authorized(): a skill can only read secrets its own
kernel-written manifest declared, an MCP server only what its registry entry
declares, a built-in tool only what BUILTIN_SECRET_ALLOWLIST says -- the
admin token proves the *caller* is cortex, this proves cortex is asking on
behalf of a caller that's actually allowed to see this particular secret.
Read-only, non-secret routes (/allowed, /pending, /check, /vault/exists,
/health) stay open -- they don't return or accept anything sensitive.
"""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Request
from pydantic import BaseModel

from cortex.kernel_service import egress_state, skills_admin, vault_crypto
from cortex.skills.util import slugify

app = FastAPI(title="cortex-kernel")

_ADMIN_TOKEN: str | None = None


def _load_vault() -> dict[str, str]:
    """Load the vault, returning a clear 503 if CORTEX_VAULT_PASSWORD is not set
    or the vault file can't be decrypted (wrong password / corrupt data)."""
    try:
        return vault_crypto.load_vault()
    except RuntimeError as e:
        raise HTTPException(503, f"Vault unavailable: {e}. Set CORTEX_VAULT_PASSWORD in .env and restart.")
    except Exception as e:
        raise HTTPException(503, f"Vault unavailable: {e}. The vault file may be corrupt or the password has changed — delete data/vault.json.enc to reset.")

BUILTIN_SECRET_ALLOWLIST = {
    # OLLAMA_TOKEN: used whenever [model]/[classifier] base_url is
    # ollama.com (agent/__init__.py's _get_api_key, cortex.classifier).
    # MODEL_API_KEY: used for any other OpenAI-compatible [model] base_url
    # (agent/__init__.py's _resolve_model_api_key) -- optional, most
    # self-hosted/local endpoints don't check auth at all.
    "agent_core": ["OLLAMA_TOKEN", "MODEL_API_KEY"],
}


def _require_admin(authorization: str | None) -> None:
    token = (authorization or "").removeprefix("Bearer ").strip()
    if _ADMIN_TOKEN is None or not token or token != _ADMIN_TOKEN:
        raise HTTPException(401, "unauthorized")


# ── Bootstrap ────────────────────────────────────────────────────────────────

class RegisterToken(BaseModel):
    """Request body for /register-admin-token."""
    token: str


@app.post("/register-admin-token")
async def register_admin_token(body: RegisterToken):
    """One-shot admin token registration.

    Accepts the bootstrap token from cortex's process and stores it for
    the lifetime of this kernel process. Every subsequent call is rejected.
    """
    global _ADMIN_TOKEN
    if _ADMIN_TOKEN is not None:
        print("[ADMIN] rejected duplicate admin-token registration attempt")
        raise HTTPException(403, "admin token already registered")
    if len(body.token) < 32:
        raise HTTPException(400, "token too short")
    _ADMIN_TOKEN = body.token
    print("[ADMIN] admin token registered")
    return {"ok": True}


# ── Vault: tool-facing ───────────────────────────────────────────────────────

def _mcp_server_secrets(server_name: str) -> list[str]:
    """Return the declared secrets for an MCP server from the registry."""
    from cortex.mcp.registry import discover_servers
    servers = discover_servers()
    return list(servers.get(server_name, {}).get("secrets", []))


def _secret_authorized(name: str, skill: str, mcp: str, builtin: str) -> bool:
    """Check whether a caller is authorized to read a named secret.

    A skill is authorized if its kernel-written manifest declares the secret
    in requires.secrets. An MCP server is authorized if its registry entry
    declares it. A built-in tool is authorized if it's in BUILTIN_SECRET_ALLOWLIST.
    None of these set -> denied.
    """
    if skill:
        manifest_path = skills_admin.ACTIVE_DIR / slugify(skill) / "manifest.json"
        if not manifest_path.exists():
            return False
        try:
            import json
            manifest = json.loads(manifest_path.read_text())
        except Exception:
            return False
        return name in (manifest.get("requires", {}).get("secrets", []) or [])
    if mcp:
        try:
            return name in _mcp_server_secrets(mcp)
        except Exception:
            return False
    if builtin:
        return name in BUILTIN_SECRET_ALLOWLIST.get(builtin, [])
    return False


@app.get("/vault/exists")
async def vault_exists(name: str):
    """Unauthenticated existence check (no value returned) -- used by the
    vault_request flow to check "is there anything left to ask for" without
    needing a skill/mcp/builtin caller identity. Leaks only a boolean."""
    try:
        return {"name": name, "exists": vault_crypto.get_secret(name) is not None}
    except RuntimeError as e:
        raise HTTPException(503, f"Vault unavailable: {e}. Set CORTEX_VAULT_PASSWORD in .env and restart.")
    except Exception as e:
        raise HTTPException(503, f"Vault unavailable: {e}.")


@app.get("/vault")
async def vault_get(name: str, skill: str = "", mcp: str = "", builtin: str = "",
                     authorization: str | None = Header(None)):
    """Fetch a decrypted secret value (admin-only + per-caller authorized).

    Requires both the admin Bearer token (proves caller is cortex's process)
    AND per-caller authorization (proves the claimed skill/MCP/built-in
    actually declared this secret). Neither check alone is sufficient.
    """
    # Admin-token auth proves the *caller* is cortex's own process (not a
    # workspace_exec shell forging skill=/mcp=/builtin= as a query string);
    # _secret_authorized then checks that the claimed caller actually
    # declared this secret. Both checks are needed -- neither alone is enough.
    _require_admin(authorization)
    if not _secret_authorized(name, skill, mcp, builtin):
        raise HTTPException(403, f"not authorized to read secret '{name}'")
    try:
        value = vault_crypto.get_secret(name)
    except RuntimeError as e:
        raise HTTPException(503, f"Vault unavailable: {e}. Set CORTEX_VAULT_PASSWORD in .env and restart.")
    except Exception as e:
        raise HTTPException(503, f"Vault unavailable: {e}.")
    if value is None:
        raise HTTPException(404, f"Secret '{name}' not found")
    return {"name": name, "value": value}


# ── Vault: admin ─────────────────────────────────────────────────────────────

class VaultSet(BaseModel):
    """Request body for /vault/set."""
    name: str
    value: str


class VaultDelete(BaseModel):
    """Request body for /vault/delete."""
    name: str


@app.get("/vault/list")
async def vault_list(authorization: str | None = Header(None)):
    """List all vault secret names (admin-only)."""
    _require_admin(authorization)
    return {"names": list(_load_vault().keys())}


@app.post("/vault/set")
async def vault_set(body: VaultSet, authorization: str | None = Header(None)):
    """Set a vault secret value (admin-only)."""
    _require_admin(authorization)
    try:
        vault_crypto.set_secret(body.name, body.value)
    except RuntimeError as e:
        raise HTTPException(503, f"Vault unavailable: {e}. Set CORTEX_VAULT_PASSWORD in .env and restart.")
    except Exception as e:
        raise HTTPException(503, f"Vault unavailable: {e}.")
    return {"ok": True}


@app.post("/vault/delete")
async def vault_delete(body: VaultDelete, authorization: str | None = Header(None)):
    """Delete a vault secret by name (admin-only)."""
    _require_admin(authorization)
    try:
        return {"deleted": vault_crypto.delete_secret(body.name)}
    except RuntimeError as e:
        raise HTTPException(503, f"Vault unavailable: {e}. Set CORTEX_VAULT_PASSWORD in .env and restart.")
    except Exception as e:
        raise HTTPException(503, f"Vault unavailable: {e}.")


@app.get("/vault/reveal")
async def vault_reveal(name: str, authorization: str | None = Header(None)):
    """Reveal a vault secret's plaintext value (admin-only)."""
    _require_admin(authorization)
    return {"value": vault_crypto.get_secret(name)}


# ── Skills: admin ────────────────────────────────────────────────────────────

class SkillApprove(BaseModel):
    """Request body for /skills/approve."""
    proposalId: str
    approver: str = "user"


class SkillDeactivate(BaseModel):
    """Request body for /skills/deactivate."""
    name: str


@app.post("/skills/approve")
async def skills_approve(body: SkillApprove, authorization: str | None = Header(None)):
    """Approve a pending skill proposal (admin-only).

    Copies the proposal from pending/<id>/ to active/<name>/, hashes all
    files, writes the manifest, and archives the previous version to history/.
    """
    _require_admin(authorization)
    try:
        manifest = skills_admin.approve_skill(body.proposalId, body.approver)
    except ValueError as e:
        raise HTTPException(400, str(e))
    print(f"[SKILLS] approved {manifest['name']} v{manifest['version']} by {body.approver}")
    return manifest


@app.post("/skills/deactivate")
async def skills_deactivate(body: SkillDeactivate, authorization: str | None = Header(None)):
    """Deactivate an active skill (admin-only).

    Archives the current version to history/ and removes it from active/.
    """
    _require_admin(authorization)
    return {"ok": skills_admin.deactivate_skill(body.name)}


@app.get("/health")
async def health():
    """Health check endpoint — returns status and default allowlist."""
    return {"status": "ok", "allowlist": egress_state.DEFAULT_ALLOWLIST}


# ── Egress session state (used by the CONNECT proxy + the chat domain-approval UI) ──

@app.get("/allowed")
async def allowed(session: str = "default"):
    """Return the allowed domains and mode for a session.

    Combines the default allowlist with the session's user-approved domains.
    Used by the chat UI to show which domains are accessible.
    """
    state = egress_state.load_state()
    s = state.get(session, {"mode": "basic", "domains": [], "pending": []})
    domains = sorted(set(egress_state.DEFAULT_ALLOWLIST + s.get("domains", [])))
    return {"domains": domains, "mode": s.get("mode", "basic"),
            "extra": s.get("domains", []), "pending": s.get("pending", [])}


@app.get("/pending")
async def pending(session: str = "default"):
    """Return pending domain approval requests for a session.

    Used by the chat UI's domain-banner polling endpoint.
    """
    state = egress_state.load_state()
    s = state.get(session, {"pending": []})
    return {"sessionId": session, "pending": s.get("pending", [])}


@app.get("/check")
async def check(session: str = "default", domain: str = "", mode: str = "basic"):
    """Check whether a domain is allowed for a session in a given mode.

    Returns {"domain": ..., "allowed": bool, "mode": ...}.
    """
    return {"domain": domain, "allowed": egress_state.is_allowed(session, domain, mode), "mode": mode}


class SetMode(BaseModel):
    """Request body for /set-mode."""
    sessionId: str
    mode: str


@app.post("/set-mode")
async def set_mode(body: SetMode, authorization: str | None = Header(None)):
    """Set a session's egress mode (admin-only).

    Synced from cortex's mode pill whenever the user changes mode.
    """
    _require_admin(authorization)
    if body.mode not in ("basic", "ask", "dangerous"):
        raise HTTPException(400, "mode must be basic, ask, or dangerous")
    state = egress_state.load_state()
    state.setdefault(body.sessionId, {"mode": body.mode, "domains": []})["mode"] = body.mode
    egress_state.save_state(state)
    return {"sessionId": body.sessionId, "mode": body.mode}


class DomainAction(BaseModel):
    """Request body for domain approval/denial routes."""
    sessionId: str
    domain: str


@app.post("/add-domain")
async def add_domain(body: DomainAction, authorization: str | None = Header(None)):
    """Request domain access for a session (admin-only).

    In ask mode: adds the domain to the session's pending list.
    In dangerous mode: adds directly to the allowlist.
    In basic mode: always denied.
    """
    _require_admin(authorization)
    state = egress_state.load_state()
    s = state.setdefault(body.sessionId, {"mode": "ask", "domains": [], "pending": []})
    s.setdefault("pending", [])
    s.setdefault("domains", [])
    mode = s["mode"]
    if mode == "dangerous":
        if body.domain not in s["domains"]:
            s["domains"].append(body.domain)
        egress_state.save_state(state)
        return {"domain": body.domain, "approved": True, "mode": mode}
    if mode == "ask":
        if body.domain not in s["pending"]:
            s["pending"].append(body.domain)
        egress_state.save_state(state)
        return {"domain": body.domain, "approved": False, "mode": mode, "pending": True}
    raise HTTPException(403, "Domain requests not allowed in basic mode")


@app.post("/approve-domain")
async def approve_domain(body: DomainAction, authorization: str | None = Header(None)):
    """Approve a pending domain request (admin-only).

    Moves the domain from the session's pending list to its allowlist.
    """
    _require_admin(authorization)
    state = egress_state.load_state()
    s = state.setdefault(body.sessionId, {"pending": [], "domains": []})
    s.setdefault("pending", [])
    s.setdefault("domains", [])
    s["pending"] = [d for d in s["pending"] if d != body.domain]
    if body.domain not in s["domains"]:
        s["domains"].append(body.domain)
    egress_state.save_state(state)
    print(f"[APPROVED] session={body.sessionId} domain={body.domain}")
    return {"domain": body.domain, "approved": True, "pending": s["pending"]}


@app.post("/deny-domain")
async def deny_domain(body: DomainAction, authorization: str | None = Header(None)):
    """Deny a pending domain request (admin-only).

    Removes the domain from the session's pending list without adding it.
    """
    _require_admin(authorization)
    state = egress_state.load_state()
    s = state.get(body.sessionId)
    if s and s.get("pending"):
        s["pending"] = [d for d in s["pending"] if d != body.domain]
        egress_state.save_state(state)
    print(f"[DENIED] session={body.sessionId} domain={body.domain}")
    return {"domain": body.domain, "denied": True}


@app.post("/remove-domain")
async def remove_domain(body: DomainAction, authorization: str | None = Header(None)):
    """Remove a domain from a session's allowlist (admin-only)."""
    _require_admin(authorization)
    state = egress_state.load_state()
    s = state.get(body.sessionId)
    if s:
        s["domains"] = [d for d in s.get("domains", []) if d != body.domain]
        egress_state.save_state(state)
    return {"ok": True, "domain": body.domain}
