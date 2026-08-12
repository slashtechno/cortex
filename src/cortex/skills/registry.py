"""Skill registry — the agent's self-improvement extension point.

Everything the agent grows at runtime is a "skill": a reviewed, hash-pinned
directory that can export tools (skill.py), a prompt/procedure (SKILL.md), or
both. Skills live on the mounted data/ volume, not src/, so a new skill goes
live on the agent's very next turn — no image rebuild.

Human review is the security boundary, not a UX nicety: the agent can only
ever write to pending/. Nothing in this module lets a skill write to active/
directly. On approval, every reviewed file's exact bytes are hashed and
pinned in a manifest; every load re-verifies each hash AND that the file set
on disk exactly matches what was reviewed — an extra unreviewed .py the
entry could import would otherwise be a way around the review gate that a
single-file hash pin doesn't catch. A file that fails either check is not
loaded, and the skill's guidance text (SKILL.md) is withheld from the system
prompt too — the gate protects what enters the model's context, not only
what executes.

Layout:
    data/skills/active/<name>/SKILL.md      — optional: procedure/prompt text
    data/skills/active/<name>/skill.py      — optional: TOOLS = [ToolSpec(...), ...]
    data/skills/active/<name>/manifest.json — {files: {name: sha256}, requires, ...}
    data/skills/active/<name>/config.json   — non-secret config VALUES (not
                                               hashed/reviewed — human- or
                                               agent-set after approval, like
                                               vault secrets aren't hashed)
    data/skills/pending/<id>/{SKILL.md,skill.py,proposal.json}
    data/skills/rejected/<id>/{...same, plus rejected_at/by/reason}
    data/skills/history/<name>/<ts>/{...full snapshot of a prior active dir}

At least one of SKILL.md / skill.py must be present. A skill.py declares the
secrets and config it needs via a module-level REQUIRES dict:

    REQUIRES = {
        "secrets": ["RESEND_API_KEY"],
        "config": [{"name": "from_address", "default": "", "description": "..."}],
    }
    TOOLS = [ToolSpec(fn=..., name=..., summary=..., description=..., capability=...)]

A prompt-only skill (SKILL.md, no skill.py) can declare `config:` in its YAML
frontmatter instead, and its body is templated with `$name`-style
placeholders from that skill's config values before being injected into the
system prompt. Secrets are never templated into a prompt — only tool code
can fetch them, via _get_secret() at call time.
"""

from __future__ import annotations

import ast
import asyncio
import importlib.util
import inspect
import json
import os
import re
import shutil
import string
import subprocess
import sys
import sysconfig
import tempfile
import uuid
from dataclasses import replace as _dc_replace
from pathlib import Path

import yaml

from cortex.tools.spec import ToolSpec, _allowed, _build_tool

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
SKILLS_DIR = _DATA_DIR / "skills"
ACTIVE_DIR = SKILLS_DIR / "active"
PENDING_DIR = SKILLS_DIR / "pending"
REJECTED_DIR = SKILLS_DIR / "rejected"
HISTORY_DIR = SKILLS_DIR / "history"
# Dedicated venv for skills' PEP 723 third-party dependencies (numpy etc.),
# kept entirely separate from cortex's own venv (sys.prefix) -- see
# _sync_skill_deps for why: it needs to be safe to exact-sync/prune, which
# would be destructive against the venv this process itself runs from.
SKILLS_VENV_DIR = SKILLS_DIR / "venv"
CONFIG_DIR = SKILLS_DIR / "config"

# ACTIVE_DIR is a separate volume, mounted read-only here and read-write only
# in kernel — cortex must not (and structurally cannot) create or write to
# it. See kernel_client.py and ARCHITECTURE.md's "Trust boundary: cortex vs
# kernel" section for why: this is what makes the review gate real rather
# than app-level convention a compromised workspace_exec could route around.
for _d in (PENDING_DIR, REJECTED_DIR, HISTORY_DIR, CONFIG_DIR):
    _d.mkdir(parents=True, exist_ok=True)

_SECRET_CALL_RE = re.compile(r"_get_secret\(\s*[\"']([A-Za-z0-9_]+)[\"']")
# SKILL.md frontmatter `permission` gates whether the skill's *prompt
# guidance text* is injected in a given mode -- a different axis from a
# tool's capability (see cortex.tools.spec), so it keeps the old three-tier
# vocabulary rather than collapsing to binary.
_VALID_TIERS = {"basic", "ask", "dangerous"}
_TIER_RANK = {"basic": 0, "ask": 1, "dangerous": 2}
_TOOLSPEC_FIELDS = {"fn", "name", "summary", "description", "capability", "guideline"}
_RESERVED_FILES = {"manifest.json"}


def _safe_id_dir(base: Path, id_: str) -> Path | None:
    """Resolve base/id_ and confirm the result is still inside base, or
    return None. Every function that joins an externally-facing id
    (proposal_id from a web form, an agent tool arg) onto PENDING_DIR or
    REJECTED_DIR goes through this instead of a bare `/` join -- an id
    containing path traversal segments (e.g. "../../etc") would otherwise
    resolve outside the intended data directory before a delete/copy/read,
    and that validation needs to live in exactly one place to actually be
    reliable, not be re-derived (or forgotten) at each call site.
    """
    if not id_ or not isinstance(id_, str):
        return None
    candidate = (base / id_).resolve()
    try:
        candidate.relative_to(base.resolve())
    except ValueError:
        return None
    return candidate


def _tier_allowed(permission: str, mode: str) -> bool:
    """Same fail-safe shape as cortex.tools.spec._allowed, for the
    three-tier SKILL.md frontmatter permission (not a tool's safe bool)."""
    return _TIER_RANK.get(mode, 0) >= _TIER_RANK.get(permission, 0)


# ── Parsing / validation (static — never executes a proposal) ─────────────────

def _parse_skill_md(text: str) -> tuple[dict, str]:
    """Split optional YAML frontmatter (between `---` fences) from the body.
    Returns ({}, text) if there's no frontmatter fence."""
    stripped = text.lstrip("\n")
    if stripped.startswith("---"):
        parts = stripped.split("---", 2)
        if len(parts) >= 3:
            try:
                fm = yaml.safe_load(parts[1]) or {}
            except yaml.YAMLError as e:
                raise ValueError(f"SKILL.md frontmatter is invalid YAML: {e}")
            if not isinstance(fm, dict):
                raise ValueError("SKILL.md frontmatter must be a YAML mapping")
            return fm, parts[2].lstrip("\n")
    return {}, text


def _validate_config_list(config: object, source: str) -> list[dict]:
    """Validate that config is a list of dicts each with a 'name' key.

    Raises ValueError if the shape is wrong. Used by both SKILL.md frontmatter
    and REQUIRES parsing to ensure consistent schema enforcement.
    """
    if not isinstance(config, list) or not all(isinstance(c, dict) and "name" in c for c in config):
        raise ValueError(f"{source} 'config' must be a list of dicts each with a 'name' key")
    return config


def _validate_skill_md(prompt: str) -> dict:
    """AST-free — YAML frontmatter only. Returns {permission, config}."""
    fm, _ = _parse_skill_md(prompt)
    permission = fm.get("permission", "basic")
    if permission not in _VALID_TIERS:
        raise ValueError(f"SKILL.md frontmatter permission must be one of {sorted(_VALID_TIERS)}, got {permission!r}")
    config = _validate_config_list(fm.get("config", []), "SKILL.md frontmatter") if "config" in fm else []
    return {"permission": permission, "config": config}


def _validate_skill_py(code: str) -> dict:
    """Static (non-executing) check that code defines a well-formed
    module-level `TOOLS = [ToolSpec(...), ...]` and, optionally, `REQUIRES`.

    Deliberately does NOT exec the proposal — unapproved code must stay
    inert until a human approves it, so this only parses the AST.
    """
    try:
        tree = ast.parse(code)
    except SyntaxError as e:
        raise ValueError(f"skill.py has a syntax error: {e}")

    tools_node = requires_node = None
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name) and t.id == "TOOLS":
                    tools_node = node.value
                elif isinstance(t, ast.Name) and t.id == "REQUIRES":
                    requires_node = node.value

    if tools_node is None:
        raise ValueError("skill.py must define a module-level `TOOLS = [ToolSpec(...), ...]` list")
    if not isinstance(tools_node, ast.List) or not tools_node.elts:
        raise ValueError("TOOLS must be a non-empty list literal, e.g. TOOLS = [ToolSpec(...)]")

    tools_meta = []
    for el in tools_node.elts:
        if not isinstance(el, ast.Call):
            raise ValueError("every TOOLS entry must be a ToolSpec(...) call")
        kwargs = {kw.arg: kw.value for kw in el.keywords if kw.arg is not None}
        unknown = set(kwargs) - _TOOLSPEC_FIELDS
        if unknown:
            raise ValueError(
                f"ToolSpec(...) has unrecognized argument(s) {sorted(unknown)} — "
                f"valid ToolSpec fields are {sorted(_TOOLSPEC_FIELDS)}"
            )
        # fn, name, summary, description have no default in the ToolSpec
        # dataclass — omitting any of them is a TypeError at import time,
        # which would otherwise only surface *after* a human approves it
        # (found empirically: a proposal once omitted summary= and passed a
        # weaker check that only required fn/name).
        for required in ("fn", "name", "summary", "description"):
            if required not in kwargs:
                raise ValueError(f"every ToolSpec(...) must set {required}= (no default — required by the ToolSpec dataclass)")
        try:
            tool_name = ast.literal_eval(kwargs["name"])
        except Exception:
            raise ValueError("ToolSpec name= must be a string literal")
        capability = None
        if "capability" in kwargs:
            try:
                capability = ast.literal_eval(kwargs["capability"])
            except Exception:
                raise ValueError("ToolSpec capability= must be a string literal or None")
            if capability is not None and not isinstance(capability, str):
                raise ValueError(f"ToolSpec capability= must be a string or None, got {capability!r}")
        tools_meta.append({"name": tool_name, "safe": capability is None})

    names = [m["name"] for m in tools_meta]
    if len(names) != len(set(names)):
        raise ValueError("TOOLS entries must have unique name= values")

    requires = {"secrets": [], "config": []}
    if requires_node is not None:
        try:
            parsed = ast.literal_eval(requires_node)
        except Exception:
            raise ValueError("REQUIRES must be a literal dict, e.g. REQUIRES = {'secrets': [...], 'config': [...]}")
        if not isinstance(parsed, dict):
            raise ValueError("REQUIRES must be a dict")
        secrets = parsed.get("secrets", [])
        if not isinstance(secrets, list) or not all(isinstance(s, str) for s in secrets):
            raise ValueError("REQUIRES['secrets'] must be a list of strings")
        config = _validate_config_list(parsed.get("config", []), "REQUIRES")
        requires = {"secrets": secrets, "config": config}

    return {"tools_meta": tools_meta, "requires": requires,
            "undeclared_secrets": undeclared_secrets(code, requires["secrets"])}


def undeclared_secrets(code: str, declared: list[str]) -> list[str]:
    """Secrets the code fetches via _get_secret() but didn't declare in
    REQUIRES. A review aid, not a gate — reliably detecting secret use via
    static analysis is fragile, so this only flags mismatches for a human to
    see in the /skills UI, it never blocks a proposal from being submitted.
    """
    used = set(_SECRET_CALL_RE.findall(code))
    return sorted(used - set(declared or []))


# Shared with cortex.kernel_service, which must hash/slugify identically —
# see skills/util.py's docstring for why it's split out.
from cortex.skills.util import sha256 as _sha256, slugify as _slugify, now_iso as _now_iso


# ── Proposals (pending) ──────────────────────────────────────────────────────

def propose_skill(
    name: str,
    summary: str,
    description: str,
    prompt: str = "",
    code: str = "",
    proposer: str = "agent",
) -> str:
    """Write a new skill proposal to pending/<id>/. Returns the proposal id.

    Never touches active/ — a proposal only becomes live via approve_skill(),
    called from the /skills UI by a human. Secrets and config are declared
    inside prompt/code (REQUIRES / SKILL.md frontmatter) and parsed here, not
    passed as separate arguments — a side-channel declaration could drift
    from what the code actually does.
    """
    if not name.strip():
        raise ValueError("name is required")
    prompt, code = prompt.strip(), code.strip()
    if not prompt and not code:
        raise ValueError("at least one of prompt (SKILL.md text) or code (skill.py) is required")

    requires = {"secrets": [], "config": []}
    tools_meta = []
    undeclared = []
    frontmatter_permission = "basic"

    if code:
        parsed = _validate_skill_py(code)
        tools_meta = parsed["tools_meta"]
        requires = parsed["requires"]
        undeclared = parsed["undeclared_secrets"]

    if prompt:
        parsed_md = _validate_skill_md(prompt)
        frontmatter_permission = parsed_md["permission"]
        existing = {c["name"] for c in requires["config"]}
        requires["config"] = requires["config"] + [c for c in parsed_md["config"] if c["name"] not in existing]

    slug = _slugify(name)

    # A second proposal for a name that already has one pending supersedes
    # it rather than sitting alongside it -- propose_skill used to always
    # mint a fresh id with no link to an earlier pending proposal of the
    # same name, so re-proposing (fixing a validation error, taking a
    # different approach after user feedback) silently left the old attempt
    # stuck in "Pending review" forever, undiffed, indistinguishable from a
    # deliberate second skill. Diffing against a *pending* sibling isn't
    # meaningful the way diff_against (below) is for an *active* skill, so
    # this just removes the stale one outright instead.
    for stub in list_pending():
        if stub.get("name") == slug:
            old_dir = _safe_id_dir(PENDING_DIR, stub["id"])
            if old_dir:
                shutil.rmtree(old_dir, ignore_errors=True)

    proposal_id = f"{slug}-{uuid.uuid4().hex[:8]}"
    proposal_dir = PENDING_DIR / proposal_id
    proposal_dir.mkdir(parents=True, exist_ok=True)
    if code:
        (proposal_dir / "skill.py").write_text(code)
    if prompt:
        (proposal_dir / "SKILL.md").write_text(prompt)

    diff_against = slug if (ACTIVE_DIR / slug / "manifest.json").exists() else None
    meta = {
        "id": proposal_id,
        "name": slug,
        "summary": summary,
        "description": description,
        "has_prompt": bool(prompt),
        "has_code": bool(code),
        "frontmatter_permission": frontmatter_permission,
        "tools_meta": tools_meta,
        "requires": requires,
        "undeclared_secrets": undeclared,
        "diff_against": diff_against,
        "proposer": proposer,
        "proposed_at": _now_iso(),
    }
    (proposal_dir / "proposal.json").write_text(json.dumps(meta, indent=2))
    return proposal_id


def edit_pending(proposal_id: str, prompt: str = "", code: str = "") -> dict:
    """Human-edit a pending proposal's own files, before it's approved.

    Only pending/ is writable this way -- once a proposal is approved its
    files are hash-pinned in active/ and a hand-edit there is treated as
    tampering (see _verify_integrity / "integrity error" in list_active()),
    by design. Editing a not-yet-reviewed proposal is the opposite case: it
    was never trusted yet, so re-validating and rewriting it in place is
    exactly propose_skill()'s own logic, applied to an existing id instead
    of minting a new one -- id/name/summary/description/diff_against/
    proposer/proposed_at all stay put; only the reviewable content and its
    derived metadata (tools_meta/requires/undeclared_secrets) change.

    Raises ValueError on the same conditions propose_skill() would (missing
    proposal, both fields blank, malformed skill.py/SKILL.md).
    """
    proposal_dir = _safe_id_dir(PENDING_DIR, proposal_id)
    meta_path = proposal_dir / "proposal.json" if proposal_dir else None
    if not meta_path or not meta_path.exists():
        raise ValueError(f"No pending proposal {proposal_id}")
    meta = json.loads(meta_path.read_text())

    prompt, code = prompt.strip(), code.strip()
    if not prompt and not code:
        raise ValueError("at least one of prompt (SKILL.md text) or code (skill.py) is required")

    requires = {"secrets": [], "config": []}
    tools_meta = []
    undeclared = []
    frontmatter_permission = "basic"

    if code:
        parsed = _validate_skill_py(code)
        tools_meta = parsed["tools_meta"]
        requires = parsed["requires"]
        undeclared = parsed["undeclared_secrets"]

    if prompt:
        parsed_md = _validate_skill_md(prompt)
        frontmatter_permission = parsed_md["permission"]
        existing = {c["name"] for c in requires["config"]}
        requires["config"] = requires["config"] + [c for c in parsed_md["config"] if c["name"] not in existing]

    code_path, prompt_path = proposal_dir / "skill.py", proposal_dir / "SKILL.md"
    if code:
        code_path.write_text(code)
    elif code_path.exists():
        code_path.unlink()
    if prompt:
        prompt_path.write_text(prompt)
    elif prompt_path.exists():
        prompt_path.unlink()

    meta.update({
        "has_prompt": bool(prompt),
        "has_code": bool(code),
        "frontmatter_permission": frontmatter_permission,
        "tools_meta": tools_meta,
        "requires": requires,
        "undeclared_secrets": undeclared,
    })
    meta_path.write_text(json.dumps(meta, indent=2))
    return meta


def list_pending() -> list[dict]:
    """Return all pending skill proposals, ordered by submission time."""
    out = []
    for d in sorted(PENDING_DIR.iterdir()):
        meta_path = d / "proposal.json"
        if meta_path.exists():
            out.append(json.loads(meta_path.read_text()))
    return out


def delete_pending(proposal_id: str) -> bool:
    """Delete a pending proposal outright -- no archive, unlike reject_skill.

    A duplicate/mistaken/superseded proposal doesn't need reject_skill's
    audit trail (a reason, a permanent row in "Rejected") -- it was never
    live, never seen by anyone but the person deleting it. Used by both the
    /skills UI's "Delete" action and skill_withdraw (the agent withdrawing
    its own not-yet-reviewed proposal). Returns False if it doesn't exist
    (or proposal_id doesn't resolve inside pending/ -- see _safe_id_dir).
    """
    proposal_dir = _safe_id_dir(PENDING_DIR, proposal_id)
    if not proposal_dir or not proposal_dir.is_dir():
        return False
    shutil.rmtree(proposal_dir, ignore_errors=True)
    return True


def get_pending(proposal_id: str) -> dict | None:
    """Return a single pending proposal with its full file contents.

    For revision proposals (diff_against set), also loads the current active
    versions of the same files so the /skills UI can render a diff.
    Returns None if the proposal doesn't exist (or proposal_id doesn't
    resolve inside pending/ -- see _safe_id_dir).
    """
    proposal_dir = _safe_id_dir(PENDING_DIR, proposal_id)
    if proposal_dir is None:
        return None
    meta_path = proposal_dir / "proposal.json"
    if not meta_path.exists():
        return None
    meta = json.loads(meta_path.read_text())
    if meta.get("has_code"):
        meta["code"] = (proposal_dir / "skill.py").read_text()
    if meta.get("has_prompt"):
        meta["prompt"] = (proposal_dir / "SKILL.md").read_text()
    if meta.get("diff_against"):
        active_dir = ACTIVE_DIR / meta["diff_against"]
        active_code = active_dir / "skill.py"
        active_prompt = active_dir / "SKILL.md"
        meta["active_code"] = active_code.read_text() if active_code.exists() else ""
        meta["active_prompt"] = active_prompt.read_text() if active_prompt.exists() else ""
    return meta


# ── Approve / reject ─────────────────────────────────────────────────────────
#
# These three write to active/ — which cortex mounts read-only — so they
# can't do that write themselves. They call kernel's admin API instead,
# authenticated with this process's bootstrap token (see kernel_client.py).
# Kernel re-reads pending/<id>/ itself (the same files the human just viewed
# the diff of on /skills) and does the actual copy + hash + manifest write +
# history archive. reject_skill still writes rejected/ locally — rejected
# proposals are inert, never imported, so no read-only boundary is needed
# there.

async def approve_skill(proposal_id: str, approver: str = "user") -> dict:
    """Promote a pending proposal to active/<name>/ via kernel. Raises
    ValueError if the proposal doesn't exist or kernel refuses."""
    from cortex import kernel_client
    if get_pending(proposal_id) is None:
        raise ValueError(f"No pending proposal {proposal_id}")
    try:
        manifest = await kernel_client.skill_approve(proposal_id, approver)
    except Exception as e:
        raise ValueError(f"kernel refused approval: {e}")
    # Best-effort, and awaited (not fire-and-forget) so the very next turn's
    # import already succeeds instead of needing one failed attempt first
    # (see the ModuleNotFoundError retry in _load_all_specs for that
    # fallback) -- but off-thread, since it shells out to `uv` with up to a
    # ~3 minute timeout and this is an async route handler: run it inline on
    # the event loop and every other request (including this one's own page
    # reload) freezes for the whole install.
    await asyncio.to_thread(_sync_skill_deps)
    invalidate_cache()
    return manifest


async def reject_skill(proposal_id: str, reason: str = "", approver: str = "user") -> None:
    """Rejected proposals are inert (never imported), so unlike approve/
    deactivate this doesn't need to go through kernel — cortex already has
    read-write access to both pending/ and rejected/ on the shared volume."""
    proposal_dir = _safe_id_dir(PENDING_DIR, proposal_id)
    meta_path = proposal_dir / "proposal.json" if proposal_dir else None
    if not meta_path or not meta_path.exists():
        raise ValueError(f"No pending proposal {proposal_id}")
    meta = json.loads(meta_path.read_text())
    meta["rejected_at"] = _now_iso()
    meta["rejected_by"] = approver
    meta["reason"] = reason

    rejected_dir = _safe_id_dir(REJECTED_DIR, proposal_id)
    if rejected_dir is None:
        raise ValueError(f"Invalid proposal id {proposal_id}")
    shutil.rmtree(rejected_dir, ignore_errors=True)
    shutil.copytree(proposal_dir, rejected_dir)
    (rejected_dir / "proposal.json").write_text(json.dumps(meta, indent=2))
    shutil.rmtree(proposal_dir)


def list_rejected() -> list[dict]:
    """Return rejected proposals, most recently rejected first."""
    dirs = sorted(REJECTED_DIR.iterdir(), key=lambda d: d.stat().st_mtime, reverse=True)
    out = []
    for d in dirs:
        p = d / "proposal.json"
        if p.exists():
            out.append(json.loads(p.read_text()))
    return out


# ── Active skills ─────────────────────────────────────────────────────────────

def list_active() -> list[dict]:
    """Return all active (approved) skills with their manifest metadata.

    Each entry includes:
    - has_warning: True if integrity check failed (file modified after approval)
    - config_values: current non-secret config values for this skill

    Integrity is checked fresh every call since cortex can't write to active/
    (read-only mount) and therefore can't persist a cached warning flag.
    """
    out = []
    for d in sorted(ACTIVE_DIR.iterdir()):
        if not d.is_dir():
            continue
        p = d / "manifest.json"
        if not p.exists():
            continue
        m = json.loads(p.read_text())
        # Checked fresh each call rather than trusting a persisted sentinel
        # file -- cortex can't write into active/ (read-only mount) so there
        # is no sentinel to persist; this is also just more correct.
        m["has_warning"] = _verify_integrity(d, m) is not None
        m["config_values"] = read_config(m["name"])
        out.append(m)
    return out


def read_skill_files(name: str) -> dict | None:
    """Read the source files (skill.py, SKILL.md) of an active skill.

    Returns {filename: content, ...} or None if the skill doesn't exist.
    Used by the /skills UI to display active skill source and by the
    agent's skill_read tool.
    """
    d = ACTIVE_DIR / _slugify(name)
    if not d.is_dir():
        return None
    out = {}
    for fname in ("skill.py", "SKILL.md"):
        p = d / fname
        if p.exists():
            out[fname] = p.read_text()
    return out or None


async def deactivate_skill(name: str) -> bool:
    """Remove an approved skill from active/ (archived to history/ first, same
    as a revision would be) — the counterpart to reject_skill for proposals
    that were already approved and are no longer wanted. Goes through kernel,
    same as approve_skill — cortex can't write to active/ itself."""
    from cortex import kernel_client
    name = _slugify(name)
    if not (ACTIVE_DIR / name).is_dir():
        return False
    result = await kernel_client.skill_deactivate(name)
    # The deactivated skill's dir is already gone from active/ by now, so
    # this reconcile naturally excludes it from the dependency union --
    # prunes anything only it needed. Off-thread for the same reason as
    # approve_skill -- see the comment there.
    await asyncio.to_thread(_sync_skill_deps)
    invalidate_cache()
    return bool(result.get("ok"))


def skill_history(name: str) -> list[dict]:
    """Return the version history of a skill as a list of snapshots.

    Each entry contains the full contents of skill.py, SKILL.md, and
    manifest.json at the time of that revision, keyed by timestamp.
    History is created automatically on every approve/revision/deactivate.
    """
    base = HISTORY_DIR / _slugify(name)
    if not base.exists():
        return []
    out = []
    for d in sorted(base.iterdir()):
        entry = {"ts": d.name}
        for fname in ("skill.py", "SKILL.md", "manifest.json"):
            p = d / fname
            if p.exists():
                entry[fname] = p.read_text()
        out.append(entry)
    return out


# ── Config (non-secret, agent-visible values) ──────────────────────────────────
#
# Declared config *schema* (names/defaults/descriptions) is part of the
# reviewed, hash-pinned skill. Config *values* are runtime data set after
# approval — like vault secrets, they're deliberately NOT hashed, so setting
# them doesn't require re-review. Unlike secrets, config is not sensitive, so
# the agent may set it directly (skill_configure) without going through the
# vault_request human-approval flow.
#
# Stored under skills/config/, not inside active/<name>/ — active/ is a
# read-only mount from cortex's side (kernel owns it), so config values,
# which do need to stay agent/human writable from cortex, live on the
# ordinary shared data volume instead.

def read_config(name: str) -> dict:
    """Read a skill's non-secret config values from disk.

    Config values live outside active/<name>/ (which is read-only from
    cortex's side) under skills/config/<name>.json. Returns {} if no
    config has been set yet.
    """
    p = CONFIG_DIR / f"{_slugify(name)}.json"
    if not p.exists():
        return {}
    try:
        return json.loads(p.read_text())
    except Exception:
        return {}


def write_config(name: str, key: str, value: str) -> dict:
    """Set a non-secret config value for an active skill.

    Validates that the key is declared in the skill's manifest before
    writing. Config values are not hashed (like vault secrets), so
    setting them doesn't require re-review.

    Args:
        name: The skill's name.
        key: The config option name (must be declared in the skill's manifest).
        value: The value to set.

    Returns:
        The updated config dict.

    Raises:
        ValueError: If the skill doesn't exist or the key isn't declared.
    """
    name = _slugify(name)
    manifest_path = ACTIVE_DIR / name / "manifest.json"
    if not manifest_path.exists():
        raise ValueError(f"no active skill named '{name}'")
    manifest = json.loads(manifest_path.read_text())
    schema_names = {c["name"] for c in manifest.get("requires", {}).get("config", [])}
    if key not in schema_names:
        raise ValueError(f"'{key}' is not a declared config option for skill '{name}'")
    cfg = read_config(name)
    cfg[key] = value
    (CONFIG_DIR / f"{name}.json").write_text(json.dumps(cfg, indent=2))
    return cfg


# ── Loading with hash pinning ────────────────────────────────────────────────

_cached_specs: list[ToolSpec] | None = None


def invalidate_cache() -> None:
    """Clear the cached skill specs so they're reloaded on the next turn.

    Called from approve_skill/deactivate_skill, the only writers to active/.
    """
    global _cached_specs
    _cached_specs = None


def _verify_integrity(active_dir: Path, manifest: dict) -> str | None:
    """None if OK, else a warning message. Checks every manifest-listed
    file's hash AND that no extra file exists in the directory beyond what
    was approved — an extra unreviewed .py the entry could import is the
    bypass a single-file hash pin doesn't catch, so "trust the exact
    reviewed bytes" has to mean "trust the exact reviewed set of files."
    """
    files = manifest.get("files", {})
    on_disk = {p.name for p in active_dir.iterdir() if p.is_file() and p.name not in _RESERVED_FILES}
    if on_disk != set(files):
        return f"file set mismatch — approved {sorted(files)}, found {sorted(on_disk)}; not loaded"
    for fname, digest in files.items():
        path = active_dir / fname
        if not path.exists() or _sha256(path.read_text()) != digest:
            return f"{fname} sha256 mismatch — modified after approval, not loaded"
    return None


# PEP 723 inline script metadata (https://peps.python.org/pep-0723/) --
# lets a skill.py declare third-party packages it needs (numpy, whatever)
# right in the file a human already reviewed and hash-pinned at approval,
# instead of requiring every possible skill dependency to already be
# preinstalled in cortex's own venv:
#
#   # /// script
#   # dependencies = ["numpy"]
#   # ///
#
# Reading and installing that block is delegated entirely to `uv` rather
# than hand-rolled here -- it's uv's own metadata format with a real
# parser/resolver behind it already; re-deriving that (regex + TOML subset
# rules, dependency resolution) would just be a second, driftable copy of
# the same logic. Dependencies get installed into a dedicated venv
# (SKILLS_VENV_DIR), never into cortex's own -- see _sync_skill_deps.


def _skills_venv_site_packages() -> Path:
    """Where SKILLS_VENV_DIR's site-packages will be once it exists --
    derived from cortex's own known-good layout (sysconfig) rather than
    hardcoding a python-version-specific path, since SKILLS_VENV_DIR is
    always built from this same interpreter (see _ensure_skills_venv)."""
    suffix = sysconfig.get_path("purelib")[len(sys.prefix):]
    return Path(str(SKILLS_VENV_DIR) + suffix)


def _ensure_skills_venv() -> None:
    """Create SKILLS_VENV_DIR if it doesn't exist yet, seeded from THIS
    process's own interpreter (sys.executable) so its site-packages are
    binary-compatible when spliced onto this process's sys.path (compiled
    extensions like numpy are ABI-sensitive to the exact Python build)."""
    if (SKILLS_VENV_DIR / "pyvenv.cfg").exists():
        return
    try:
        subprocess.run(
            ["uv", "venv", str(SKILLS_VENV_DIR), "--python", sys.executable],
            check=True, capture_output=True, timeout=60, text=True,
        )
    except Exception as e:
        detail = e.stderr if isinstance(e, subprocess.CalledProcessError) else str(e)
        print(f"[skills] failed to create skills venv: {detail}", file=sys.stderr)


def _activate_skills_venv() -> None:
    """Add SKILLS_VENV_DIR's site-packages to sys.path (idempotent) so a
    skill.py's imports of packages installed there can resolve, and its
    bin/ to PATH so a skill that shells out to a bare command name (e.g.
    a CLI installed alongside a declared dependency, like
    `huggingface-cli`) can find it. Must run before any skill.py import
    is attempted.

    Does NOT make skill.py's own dependencies resolve for anything that
    invokes sys.executable directly (e.g. some libraries' "pip install
    the missing model" fallbacks) -- sys.executable is always cortex's
    own interpreter here, since skills are imported in-process via
    importlib rather than run as a subprocess of the skills venv's
    python. That class of failure has to be prevented by the skill
    declaring everything it needs as a real dependency instead."""
    _ensure_skills_venv()
    site_packages = str(_skills_venv_site_packages())
    if site_packages not in sys.path:
        sys.path.append(site_packages)
    bin_dir = str(SKILLS_VENV_DIR / "bin")
    path_dirs = os.environ.get("PATH", "").split(os.pathsep)
    if bin_dir not in path_dirs:
        # Appended, not prepended -- a bare `python`/`python3` on PATH
        # inside skill code should still resolve to cortex's own
        # interpreter, not silently shadow it with the skills venv's.
        os.environ["PATH"] = os.pathsep.join([*path_dirs, bin_dir])


def _skill_dependencies_via_uv(src_path: Path) -> list[str]:
    """Read a skill.py's declared PEP 723 dependencies via uv's own
    parser/resolver, not a hand-rolled one.

    NOTE: `uv workspace metadata --script` is EXPERIMENTAL as of uv 0.12
    (may change without warning; gated behind --preview-features
    workspace-metadata). Accepted deliberately -- PEP 723 tooling is an
    actively developed uv feature likely headed for stabilization, not
    something obscure. Best-effort: a parse failure or schema change just
    means this skill contributes nothing to this reconcile's dependency
    union (logged, not raised) -- worst case is a stale/missing package
    for one skill until the next successful sync, not a crash."""
    try:
        result = subprocess.run(
            ["uv", "workspace", "metadata", "--script", str(src_path),
             "--preview-features", "workspace-metadata"],
            check=True, capture_output=True, timeout=60, text=True,
        )
        data = json.loads(result.stdout)
        for node in data.get("resolution", {}).values():
            if isinstance(node, dict) and node.get("kind") == "script":
                return sorted({
                    dep["id"].split("==")[0].split("@")[0]
                    for dep in node.get("dependencies", [])
                    if isinstance(dep, dict) and "id" in dep
                })
        return []
    except Exception as e:
        detail = e.stderr if isinstance(e, subprocess.CalledProcessError) else str(e)
        print(f"[skills] failed to read dependencies for {src_path.parent.name}: {detail}", file=sys.stderr)
        return []


def _sync_skill_deps() -> None:
    """Reconcile SKILLS_VENV_DIR to exactly what the currently active
    skillset needs, combined -- installs anything newly required and
    uninstalls anything no longer declared by ANY active skill (e.g.
    after a deactivation, or a skill.py edit that dropped a dependency).
    Safe to exact-sync (uv's default, no --inexact) because this venv is
    used for nothing but skill dependencies -- contrast _ensure_skills_venv
    which only ever creates it, never prunes it.

    `uv sync --script` only sees one script's declared deps at a time, so
    syncing skill B's script right after skill A's would prune away A's
    packages -- unioning every active skill's deps into one synthetic
    combined script first, then syncing THAT, keeps the exact-sync/prune
    behavior but scoped to the whole skillset instead of one skill.

    Best-effort; called after approve/deactivate and as a self-heal retry
    on a skill's ModuleNotFoundError in _load_all_specs."""
    _ensure_skills_venv()
    all_deps: set[str] = set()
    for active_dir in sorted(ACTIVE_DIR.iterdir()):
        if not active_dir.is_dir():
            continue
        skill_py = active_dir / "skill.py"
        if skill_py.exists():
            all_deps.update(_skill_dependencies_via_uv(skill_py))
    combined = "# /// script\n# dependencies = " + json.dumps(sorted(all_deps)) + "\n# ///\n"
    fd, combined_path = tempfile.mkstemp(suffix=".py")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(combined)
        # --active (not --python): --python would have uv resolve/cache a
        # SEPARATE managed "script environment" keyed off the interpreter,
        # not sync into SKILLS_VENV_DIR itself -- confirmed the hard way
        # (uv logs "Creating script environment at: ~/.cache/uv/..." and
        # SKILLS_VENV_DIR stays untouched). --active targets whatever
        # VIRTUAL_ENV points to, so pass that explicitly.
        env = {**os.environ, "VIRTUAL_ENV": str(SKILLS_VENV_DIR)}
        subprocess.run(
            ["uv", "sync", "--script", combined_path, "--active"],
            check=True, capture_output=True, timeout=180, text=True, env=env,
        )
    except Exception as e:
        detail = e.stderr if isinstance(e, subprocess.CalledProcessError) else str(e)
        print(f"[skills] failed to sync combined skill dependencies {sorted(all_deps)}: {detail}", file=sys.stderr)
    finally:
        os.unlink(combined_path)


def _import_skill_tools(name: str, src_path: Path) -> list[ToolSpec]:
    """Import a skill's skill.py and return its TOOLS list.

    The module is loaded into sys.modules under a synthetic name so
    multiple skills don't collide. Integrity is verified by the caller
    before this is called.
    """
    module_name = f"cortex_skill_{name}"
    spec = importlib.util.spec_from_file_location(module_name, src_path)
    if spec is None or spec.loader is None:
        return []
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    tools = getattr(module, "TOOLS", None)
    if not isinstance(tools, list) or not tools or not all(isinstance(t, ToolSpec) for t in tools):
        raise TypeError(f"{src_path} does not define a module-level TOOLS = [ToolSpec(...), ...]")
    return tools


def _bind_skill_context(name: str, spec: ToolSpec) -> ToolSpec:
    """Wrap a skill's tool fn so cortex.skills.runtime.get_config() inside it
    knows which skill's config.json to read, mirroring how
    agent/tools.py's _current_session contextvar binds the session id."""
    import functools
    from cortex.skills.runtime import _current_skill

    original_fn = spec.fn

    @functools.wraps(original_fn)
    async def wrapped(*args, **kwargs):
        token = _current_skill.set(name)
        try:
            result = original_fn(*args, **kwargs)
            if inspect.isawaitable(result):
                result = await result
            return result
        except SystemExit as e:
            # A third-party dependency calling sys.exit() on failure (e.g.
            # spacy's run_command does this when a subprocess it shells out
            # to fails) raises SystemExit, which is a BaseException -- every
            # layer above here (langgraph's tool_node, langchain's tool
            # base) only catches Exception, so left alone this unwinds
            # straight through the ASGI stack and kills the whole cortex
            # process, taking down every other session with it. Reviewed
            # human-approved skill code is still untrusted at the "it can
            # misbehave" level (see module docstring); a broken skill tool
            # must fail as an ordinary tool error the agent can see and
            # report, never a process crash.
            raise RuntimeError(f"skill '{name}' tool exited via sys.exit({e.code})") from e
        finally:
            _current_skill.reset(token)

    return _dc_replace(spec, fn=wrapped)


def _load_all_specs() -> list[ToolSpec]:
    """Import every active skill's TOOLS, verifying its pinned hashes first.
    Prompt-only skills (no skill.py) contribute no ToolSpecs here — see
    get_skill_guidance() for their SKILL.md text."""
    _activate_skills_venv()
    resynced = False  # at most one _sync_skill_deps() retry per call, not per skill
    specs: list[ToolSpec] = []
    for active_dir in sorted(ACTIVE_DIR.iterdir()):
        if not active_dir.is_dir():
            continue
        manifest_path = active_dir / "manifest.json"
        if not manifest_path.exists():
            continue
        try:
            manifest = json.loads(manifest_path.read_text())
        except Exception:
            continue
        name = manifest.get("name")
        if not name:
            continue
        warning = _verify_integrity(active_dir, manifest)
        if warning:
            # active/ is read-only from here (kernel owns it) so there's
            # nowhere on disk to persist this — log it and skip loading.
            # list_active() computes has_warning fresh for the /skills UI.
            print(f"[skills] {name}: {warning}", file=sys.stderr)
            continue
        if "skill.py" not in manifest.get("files", {}):
            continue
        skill_py = active_dir / "skill.py"
        try:
            tool_specs = _import_skill_tools(name, skill_py)
        except ModuleNotFoundError:
            # Likely a missing PEP 723 dependency that wasn't synced yet
            # (e.g. approved before this mechanism existed, or approval-time
            # sync failed transiently) -- resync once per call (not once per
            # skill; it's a full reconcile of the whole active skillset, see
            # _sync_skill_deps), then retry every skill hit so far in order.
            if not resynced:
                _sync_skill_deps()
                resynced = True
            try:
                tool_specs = _import_skill_tools(name, skill_py)
            except Exception as e:
                print(f"[skills] {name}: failed to import: {e}", file=sys.stderr)
                continue
        except Exception as e:
            print(f"[skills] {name}: failed to import: {e}", file=sys.stderr)
            continue
        specs.extend(_bind_skill_context(name, s) for s in tool_specs)
    return specs


def get_skill_specs(mode: str = "basic") -> list[ToolSpec]:
    """Active skill ToolSpecs available for the given mode.

    Cached in-process until invalidate_cache() is called (from approve_skill/
    deactivate_skill, the only writers to active/) — cheap since there are
    only ever a handful of skill files.
    """
    global _cached_specs
    if _cached_specs is None:
        _cached_specs = _load_all_specs()
    return [s for s in _cached_specs if _allowed(s.capability, mode)]


def get_skill_tools(mode: str = "basic") -> list:
    """LangChain tools for active skills available in the given mode — reuses
    the same _build_tool() wrapping built-in tools go through, so skill and
    built-in tools are indistinguishable to the agent's tool-calling loop."""
    return [_build_tool(s) for s in get_skill_specs(mode)]


def _skill_available_in_mode(manifest: dict, mode: str) -> bool:
    """Check whether a skill is available in the given mode based on its
    tools' safety or its frontmatter permission (prompt-only skills)."""
    tools_meta = manifest.get("tools_meta") or []
    if tools_meta:
        return any(t.get("safe", True) or mode in ("ask", "dangerous") for t in tools_meta)
    return _tier_allowed(manifest.get("frontmatter_permission", "basic"), mode)


def get_skill_guidance(mode: str = "basic") -> str:
    """Templated SKILL.md bodies for active skills available in this mode,
    ready to append to the system prompt.

    Not cached — cheap (a handful of small file reads) and must reflect live
    config edits on the very next turn, same as get_skill_specs()'s no-rebuild
    promise. Verifies integrity itself rather than trusting a .warning file
    left by get_skill_specs(), so it's correct regardless of call order: an
    unverified SKILL.md must never reach the model's context.
    """
    blocks = []
    for active_dir in sorted(ACTIVE_DIR.iterdir()):
        if not active_dir.is_dir():
            continue
        manifest_path = active_dir / "manifest.json"
        prompt_path = active_dir / "SKILL.md"
        if not manifest_path.exists() or not prompt_path.exists():
            continue
        try:
            manifest = json.loads(manifest_path.read_text())
        except Exception:
            continue
        if _verify_integrity(active_dir, manifest) is not None:
            continue
        if not _skill_available_in_mode(manifest, mode):
            continue
        config = read_config(manifest["name"])
        values = {c["name"]: config.get(c["name"], c.get("default", ""))
                  for c in manifest.get("requires", {}).get("config", [])}
        _, body = _parse_skill_md(prompt_path.read_text())
        templated = string.Template(body).safe_substitute(values)
        blocks.append(f"### Skill: {manifest['name']}\n{templated.strip()}")
    return "\n\n".join(blocks)
