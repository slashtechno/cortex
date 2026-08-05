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

BUILTIN_SECRET_ALLOWLIST = {
    "web_search": ["OLLAMA_TOKEN"],
    "web_fetch": ["OLLAMA_TOKEN"],
    "agent_core": ["OLLAMA_TOKEN"],  # agent/__init__.py's model client
}


def _require_admin(authorization: str | None) -> None:
    token = (authorization or "").removeprefix("Bearer ").strip()
    if _ADMIN_TOKEN is None or not token or token != _ADMIN_TOKEN:
        raise HTTPException(401, "unauthorized")


# ── Bootstrap ────────────────────────────────────────────────────────────────

class RegisterToken(BaseModel):
    token: str


@app.post("/register-admin-token")
async def register_admin_token(body: RegisterToken):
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
    from cortex.mcp.registry import discover_servers
    servers = discover_servers()
    return list(servers.get(server_name, {}).get("secrets", []))


def _secret_authorized(name: str, skill: str, mcp: str, builtin: str) -> bool:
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
    return {"name": name, "exists": vault_crypto.get_secret(name) is not None}


@app.get("/vault")
async def vault_get(name: str, skill: str = "", mcp: str = "", builtin: str = "",
                     authorization: str | None = Header(None)):
    # Admin-token auth proves the *caller* is cortex's own process (not a
    # workspace_exec shell forging skill=/mcp=/builtin= as a query string);
    # _secret_authorized then checks that the claimed caller actually
    # declared this secret. Both checks are needed -- neither alone is enough.
    _require_admin(authorization)
    if not _secret_authorized(name, skill, mcp, builtin):
        raise HTTPException(403, f"not authorized to read secret '{name}'")
    value = vault_crypto.get_secret(name)
    if value is None:
        raise HTTPException(404, f"Secret '{name}' not found")
    return {"name": name, "value": value}


# ── Vault: admin ─────────────────────────────────────────────────────────────

class VaultSet(BaseModel):
    name: str
    value: str


class VaultDelete(BaseModel):
    name: str


@app.get("/vault/list")
async def vault_list(authorization: str | None = Header(None)):
    _require_admin(authorization)
    return {"names": list(vault_crypto.load_vault().keys())}


@app.post("/vault/set")
async def vault_set(body: VaultSet, authorization: str | None = Header(None)):
    _require_admin(authorization)
    vault_crypto.set_secret(body.name, body.value)
    return {"ok": True}


@app.post("/vault/delete")
async def vault_delete(body: VaultDelete, authorization: str | None = Header(None)):
    _require_admin(authorization)
    return {"deleted": vault_crypto.delete_secret(body.name)}


@app.get("/vault/reveal")
async def vault_reveal(name: str, authorization: str | None = Header(None)):
    _require_admin(authorization)
    return {"value": vault_crypto.get_secret(name)}


# ── Skills: admin ────────────────────────────────────────────────────────────

class SkillApprove(BaseModel):
    proposalId: str
    approver: str = "user"


class SkillDeactivate(BaseModel):
    name: str


@app.post("/skills/approve")
async def skills_approve(body: SkillApprove, authorization: str | None = Header(None)):
    _require_admin(authorization)
    try:
        manifest = skills_admin.approve_skill(body.proposalId, body.approver)
    except ValueError as e:
        raise HTTPException(400, str(e))
    print(f"[SKILLS] approved {manifest['name']} v{manifest['version']} by {body.approver}")
    return manifest


@app.post("/skills/deactivate")
async def skills_deactivate(body: SkillDeactivate, authorization: str | None = Header(None)):
    _require_admin(authorization)
    return {"ok": skills_admin.deactivate_skill(body.name)}


@app.get("/health")
async def health():
    return {"status": "ok", "allowlist": egress_state.DEFAULT_ALLOWLIST}


# ── Egress session state (used by the CONNECT proxy + the chat domain-approval UI) ──

@app.get("/allowed")
async def allowed(session: str = "default"):
    state = egress_state.load_state()
    s = state.get(session, {"mode": "basic", "domains": [], "pending": []})
    domains = sorted(set(egress_state.DEFAULT_ALLOWLIST + s.get("domains", [])))
    return {"domains": domains, "mode": s.get("mode", "basic"),
            "extra": s.get("domains", []), "pending": s.get("pending", [])}


@app.get("/pending")
async def pending(session: str = "default"):
    state = egress_state.load_state()
    s = state.get(session, {"pending": []})
    return {"sessionId": session, "pending": s.get("pending", [])}


@app.get("/check")
async def check(session: str = "default", domain: str = "", mode: str = "basic"):
    return {"domain": domain, "allowed": egress_state.is_allowed(session, domain, mode), "mode": mode}


class SetMode(BaseModel):
    sessionId: str
    mode: str


@app.post("/set-mode")
async def set_mode(body: SetMode, authorization: str | None = Header(None)):
    _require_admin(authorization)
    if body.mode not in ("basic", "ask", "dangerous"):
        raise HTTPException(400, "mode must be basic, ask, or dangerous")
    state = egress_state.load_state()
    state.setdefault(body.sessionId, {"mode": body.mode, "domains": []})["mode"] = body.mode
    egress_state.save_state(state)
    return {"sessionId": body.sessionId, "mode": body.mode}


class DomainAction(BaseModel):
    sessionId: str
    domain: str


@app.post("/add-domain")
async def add_domain(body: DomainAction, authorization: str | None = Header(None)):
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
    _require_admin(authorization)
    state = egress_state.load_state()
    s = state.get(body.sessionId)
    if s:
        s["domains"] = [d for d in s.get("domains", []) if d != body.domain]
        egress_state.save_state(state)
    return {"ok": True, "domain": body.domain}
