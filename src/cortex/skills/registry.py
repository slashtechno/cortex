"""Skill registry — the agent's self-improvement extension point.

Skills are ToolSpecs the agent proposes at runtime (see agent/tools.py's
ToolSpec dataclass, which this module reuses unmodified so skills plug into
the exact same discovery/system-prompt/StructuredTool machinery as built-in
tools). Skills live on the mounted data/ volume, not src/, so a new skill
goes live on the agent's very next turn — no image rebuild.

Human review is the security boundary, not a UX nicety: the agent can only
ever write to pending/. Nothing in this module lets a skill write to active/
directly. On approval, the exact reviewed bytes are hashed and pinned in a
sidecar .json; every load re-checks that hash, so an approved file can't be
silently swapped out from under a human's review.

Layout:
    data/skills/active/<name>.py     — approved, currently loaded
    data/skills/active/<name>.json   — {sha256, version, permission, ...}
    data/skills/pending/<id>.py      — awaiting review (new skill or revision)
    data/skills/pending/<id>.json    — proposal metadata
    data/skills/rejected/<id>.{py,json}
    data/skills/history/<name>/<ts>.py — prior approved versions, kept on
                                          every re-approval (rollback/audit)
"""

from __future__ import annotations

import ast
import hashlib
import importlib.util
import json
import os
import re
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from cortex.agent.tools import ToolSpec, _allowed, _build_tool

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
SKILLS_DIR = _DATA_DIR / "skills"
ACTIVE_DIR = SKILLS_DIR / "active"
PENDING_DIR = SKILLS_DIR / "pending"
REJECTED_DIR = SKILLS_DIR / "rejected"
HISTORY_DIR = SKILLS_DIR / "history"

for _d in (ACTIVE_DIR, PENDING_DIR, REJECTED_DIR, HISTORY_DIR):
    _d.mkdir(parents=True, exist_ok=True)

_SECRET_CALL_RE = re.compile(r"_get_secret\(\s*[\"']([A-Za-z0-9_]+)[\"']")
_VALID_PERMISSIONS = {"chat", "cowork", "full"}
_TOOLSPEC_FIELDS = {"fn", "name", "summary", "description", "permission", "guideline"}


def _validate_skill_code(code: str) -> None:
    """Static (non-executing) check that the code defines a well-formed
    module-level `SKILL = ToolSpec(...)`.

    Deliberately does NOT exec the proposal — unapproved code must stay
    inert until a human approves it, so this only parses the AST. It exists
    to catch mistakes (found empirically: the agent once wrote
    `ToolSpec(func=..., ...)` instead of `fn=...`) at proposal time, so the
    agent gets a precise error back and can fix it immediately, rather than
    a human approving code that only fails — silently, until something else
    happens to trigger a load — after approval.
    """
    try:
        tree = ast.parse(code)
    except SyntaxError as e:
        raise ValueError(f"code has a syntax error: {e}")

    skill_call = None
    for node in ast.walk(tree):
        if (isinstance(node, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == "SKILL" for t in node.targets)
                and isinstance(node.value, ast.Call)):
            skill_call = node.value
            break
    if skill_call is None:
        raise ValueError("code must define a module-level `SKILL = ToolSpec(...)` call")

    kwargs = {kw.arg for kw in skill_call.keywords if kw.arg is not None}
    unknown = kwargs - _TOOLSPEC_FIELDS
    if unknown:
        raise ValueError(
            f"ToolSpec(...) has unrecognized argument(s) {sorted(unknown)} — "
            f"valid ToolSpec fields are {sorted(_TOOLSPEC_FIELDS)}"
        )
    if "fn" not in kwargs and not skill_call.args:
        raise ValueError("ToolSpec(...) must set fn= (the function this skill calls)")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9_]+", "_", name.lower()).strip("_")
    return slug or "skill"


def undeclared_secrets(code: str, declared: list[str]) -> list[str]:
    """Secrets the code fetches via _get_secret() but didn't declare.

    A review aid, not a gate — reliably detecting secret use via static
    analysis is fragile, so this only flags mismatches for a human to see
    in the /skills UI, it never blocks a proposal from being submitted.
    """
    used = set(_SECRET_CALL_RE.findall(code))
    return sorted(used - set(declared or []))


# ── Proposals (pending) ──────────────────────────────────────────────────────

def propose_skill(
    name: str,
    code: str,
    summary: str,
    description: str,
    permission: str = "cowork",
    secrets_declared: list[str] | None = None,
    proposer: str = "agent",
) -> str:
    """Write a new skill proposal to pending/. Returns the proposal id.

    Never touches active/ — a proposal only becomes live via approve_skill(),
    called from the /skills UI by a human.
    """
    if permission not in _VALID_PERMISSIONS:
        raise ValueError(f"permission must be one of {_VALID_PERMISSIONS}, got {permission!r}")
    _validate_skill_code(code)

    secrets_declared = secrets_declared or []
    slug = _slugify(name)
    proposal_id = f"{slug}-{uuid.uuid4().hex[:8]}"
    diff_against = slug if (ACTIVE_DIR / f"{slug}.py").exists() else None

    (PENDING_DIR / f"{proposal_id}.py").write_text(code)
    meta = {
        "id": proposal_id,
        "name": slug,
        "summary": summary,
        "description": description,
        "permission": permission,
        "secrets_declared": secrets_declared,
        "undeclared_secrets": undeclared_secrets(code, secrets_declared),
        "diff_against": diff_against,
        "proposer": proposer,
        "proposed_at": _now_iso(),
    }
    (PENDING_DIR / f"{proposal_id}.json").write_text(json.dumps(meta, indent=2))
    return proposal_id


def list_pending() -> list[dict]:
    return [json.loads(p.read_text()) for p in sorted(PENDING_DIR.glob("*.json"))]


def get_pending(proposal_id: str) -> dict | None:
    meta_path = PENDING_DIR / f"{proposal_id}.json"
    code_path = PENDING_DIR / f"{proposal_id}.py"
    if not meta_path.exists() or not code_path.exists():
        return None
    meta = json.loads(meta_path.read_text())
    meta["code"] = code_path.read_text()
    if meta.get("diff_against"):
        active_path = ACTIVE_DIR / f"{meta['diff_against']}.py"
        meta["active_code"] = active_path.read_text() if active_path.exists() else ""
    return meta


# ── Approve / reject ─────────────────────────────────────────────────────────

def approve_skill(proposal_id: str, approver: str = "user") -> dict:
    """Promote a pending proposal to active/, pinning its sha256.

    If this is a revision of an existing skill, the prior approved version is
    archived to history/ first (rollback/audit trail) before being replaced —
    the agent cannot edit an approved file in place; every change is a new
    proposal that goes through this same review gate again.
    """
    meta = get_pending(proposal_id)
    if meta is None:
        raise ValueError(f"No pending proposal {proposal_id}")
    name = meta["name"]
    code = meta["code"]

    active_path = ACTIVE_DIR / f"{name}.py"
    active_meta_path = ACTIVE_DIR / f"{name}.json"
    version = 1
    if active_path.exists():
        hist_dir = HISTORY_DIR / name
        hist_dir.mkdir(parents=True, exist_ok=True)
        ts = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
        (hist_dir / f"{ts}.py").write_text(active_path.read_text())
        if active_meta_path.exists():
            try:
                version = json.loads(active_meta_path.read_text()).get("version", 0) + 1
            except Exception:
                version = 1

    active_path.write_text(code)
    active_meta = {
        "name": name,
        "summary": meta["summary"],
        "description": meta["description"],
        "permission": meta["permission"],
        "secrets_declared": meta["secrets_declared"],
        "sha256": _sha256(code),
        "version": version,
        "approved_at": _now_iso(),
        "approved_by": approver,
    }
    active_meta_path.write_text(json.dumps(active_meta, indent=2))
    (ACTIVE_DIR / f"{name}.warning").unlink(missing_ok=True)

    (PENDING_DIR / f"{proposal_id}.py").unlink(missing_ok=True)
    (PENDING_DIR / f"{proposal_id}.json").unlink(missing_ok=True)
    invalidate_cache()
    return active_meta


def reject_skill(proposal_id: str, reason: str = "", approver: str = "user") -> None:
    meta_path = PENDING_DIR / f"{proposal_id}.json"
    code_path = PENDING_DIR / f"{proposal_id}.py"
    if not meta_path.exists():
        raise ValueError(f"No pending proposal {proposal_id}")
    meta = json.loads(meta_path.read_text())
    meta["rejected_at"] = _now_iso()
    meta["rejected_by"] = approver
    meta["reason"] = reason
    (REJECTED_DIR / f"{proposal_id}.json").write_text(json.dumps(meta, indent=2))
    if code_path.exists():
        (REJECTED_DIR / f"{proposal_id}.py").write_text(code_path.read_text())
    meta_path.unlink(missing_ok=True)
    code_path.unlink(missing_ok=True)


def list_rejected() -> list[dict]:
    return [json.loads(p.read_text()) for p in sorted(REJECTED_DIR.glob("*.json"),
                                                        key=lambda p: p.stat().st_mtime,
                                                        reverse=True)]


# ── Active skills ─────────────────────────────────────────────────────────────

def list_active() -> list[dict]:
    return [json.loads(p.read_text()) for p in sorted(ACTIVE_DIR.glob("*.json"))]


def read_skill_source(name: str) -> str | None:
    path = ACTIVE_DIR / f"{_slugify(name)}.py"
    return path.read_text() if path.exists() else None


def deactivate_skill(name: str) -> bool:
    """Remove an approved skill from active/ (archived to history/ first, same
    as a revision would be) — the counterpart to reject_skill for proposals
    that were already approved and are no longer wanted."""
    name = _slugify(name)
    active_path = ACTIVE_DIR / f"{name}.py"
    active_meta_path = ACTIVE_DIR / f"{name}.json"
    if not active_path.exists():
        return False
    hist_dir = HISTORY_DIR / name
    hist_dir.mkdir(parents=True, exist_ok=True)
    ts = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    (hist_dir / f"{ts}-deactivated.py").write_text(active_path.read_text())
    active_path.unlink()
    active_meta_path.unlink(missing_ok=True)
    (ACTIVE_DIR / f"{name}.warning").unlink(missing_ok=True)
    invalidate_cache()
    return True


def skill_history(name: str) -> list[dict]:
    hist_dir = HISTORY_DIR / _slugify(name)
    if not hist_dir.exists():
        return []
    return [{"ts": p.stem, "code": p.read_text()} for p in sorted(hist_dir.glob("*.py"))]


# ── Loading with hash pinning ────────────────────────────────────────────────

_cached_specs: list[ToolSpec] | None = None


def invalidate_cache() -> None:
    global _cached_specs
    _cached_specs = None


def _load_all_specs() -> list[ToolSpec]:
    """Import every active skill, verifying its pinned hash first.

    A file whose on-disk bytes no longer match the sha256 pinned at approval
    time is skipped and flagged (via a sidecar .warning file surfaced on
    /skills) rather than loaded — approval only ever trusts the exact bytes
    that were reviewed, never "whatever is in active/ right now."
    """
    specs: list[ToolSpec] = []
    for meta_path in sorted(ACTIVE_DIR.glob("*.json")):
        try:
            meta = json.loads(meta_path.read_text())
        except Exception:
            continue
        name = meta.get("name")
        src_path = ACTIVE_DIR / f"{name}.py"
        if not name or not src_path.exists():
            continue
        code = src_path.read_text()
        if _sha256(code) != meta.get("sha256"):
            (ACTIVE_DIR / f"{name}.warning").write_text(
                "sha256 mismatch — file modified after approval, not loaded"
            )
            continue
        try:
            spec = _import_skill(name, src_path)
        except Exception as e:
            (ACTIVE_DIR / f"{name}.warning").write_text(f"failed to import: {e}")
            continue
        if spec is not None:
            specs.append(spec)
    return specs


def _import_skill(name: str, src_path: Path) -> ToolSpec | None:
    module_name = f"cortex_skill_{name}"
    spec = importlib.util.spec_from_file_location(module_name, src_path)
    if spec is None or spec.loader is None:
        return None
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    skill_spec = getattr(module, "SKILL", None)
    if not isinstance(skill_spec, ToolSpec):
        raise TypeError(f"{src_path} does not define a module-level SKILL = ToolSpec(...)")
    return skill_spec


def get_skill_specs(mode: str = "chat") -> list[ToolSpec]:
    """Active skill ToolSpecs available for the given mode.

    Cached in-process until invalidate_cache() is called (from approve_skill,
    the only writer to active/) — cheap since there are only ever a handful
    of skill files.
    """
    global _cached_specs
    if _cached_specs is None:
        _cached_specs = _load_all_specs()
    return [s for s in _cached_specs if _allowed(s.permission, mode)]


def get_skill_tools(mode: str = "chat") -> list:
    """LangChain tools for active skills available in the given mode — reuses
    the same _build_tool() wrapping built-in tools go through, so skill and
    built-in tools are indistinguishable to the agent's tool-calling loop."""
    return [_build_tool(s) for s in get_skill_specs(mode)]
