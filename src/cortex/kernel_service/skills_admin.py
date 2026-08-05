"""Skill approve/deactivate — the two operations that write to active/, so
the two operations cortex (read-only on active/) can't do itself. Reads
pending/<id>/ off the ordinary shared data volume — the same files the human
just reviewed the diff of on /skills — and does the copy + hash + manifest
write + history archive.

reject_skill isn't here: a rejected proposal is inert (never imported), so
it stays a plain cortex-side file move in cortex.skills.registry — no
read-only boundary applies to it.
"""

from __future__ import annotations

import json
import os
import shutil
import time
from pathlib import Path

from cortex.kernel_service import vault_crypto
from cortex.skills.util import now_iso, sha256, slugify

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
SKILLS_DIR = _DATA_DIR / "skills"
ACTIVE_DIR = SKILLS_DIR / "active"
PENDING_DIR = SKILLS_DIR / "pending"
HISTORY_DIR = SKILLS_DIR / "history"
VAULT_REQUESTS_PATH = _DATA_DIR / "vault_requests.json"

ACTIVE_DIR.mkdir(parents=True, exist_ok=True)


def _archive_to_history(name: str, active_dir: Path, suffix: str = "") -> None:
    """Copy the current active skill directory to history before modifying it.

    Creates a timestamped snapshot under history/<name>/<ts> so previous
    versions can be reviewed or restored.
    """
    ts = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    shutil.copytree(active_dir, HISTORY_DIR / name / f"{ts}{suffix}")


def _add_vault_request(name: str, reason: str) -> str:
    """Mirrors cortex.vault.requests.add_request -- kernel has direct vault
    access so it can check "already set" itself rather than round-tripping
    back into cortex."""
    if vault_crypto.get_secret(name) is not None:
        return ""
    requests = []
    if VAULT_REQUESTS_PATH.exists():
        try:
            requests = json.loads(VAULT_REQUESTS_PATH.read_text())
        except Exception:
            requests = []
    for r in requests:
        if r.get("name") == name and r.get("status") == "pending":
            return r["id"]
    import uuid
    req_id = uuid.uuid4().hex[:12]
    requests.append({
        "id": req_id, "name": name, "reason": reason,
        "status": "pending", "requested_at": time.time(),
    })
    VAULT_REQUESTS_PATH.parent.mkdir(parents=True, exist_ok=True)
    VAULT_REQUESTS_PATH.write_text(json.dumps(requests, indent=2))
    return req_id


def approve_skill(proposal_id: str, approver: str) -> dict:
    """Promote a pending proposal to active/<name>/.

    Reads the proposal from pending/<id>/, copies its files to active/<name>/,
    computes SHA-256 hashes for every file, writes a manifest.json with the
    hashes and metadata, archives any previous version to history/, and
    auto-requests any declared secrets that aren't yet in the vault.

    Args:
        proposal_id: The pending proposal's directory name.
        approver: Human-readable name of the approving user.

    Returns:
        The skill manifest dict.

    Raises:
        ValueError: If the proposal doesn't exist.
    """
    proposal_dir = PENDING_DIR / proposal_id
    meta_path = proposal_dir / "proposal.json"
    if not meta_path.exists():
        raise ValueError(f"no pending proposal {proposal_id}")
    meta = json.loads(meta_path.read_text())
    name = meta["name"]
    active_dir = ACTIVE_DIR / name

    version = 1
    if active_dir.exists():
        _archive_to_history(name, active_dir)
        old_manifest = active_dir / "manifest.json"
        if old_manifest.exists():
            try:
                version = json.loads(old_manifest.read_text()).get("version", 0) + 1
            except Exception:
                version = 1
        shutil.rmtree(active_dir)

    active_dir.mkdir(parents=True, exist_ok=True)
    files = {}
    if meta.get("has_code"):
        code = (proposal_dir / "skill.py").read_text()
        (active_dir / "skill.py").write_text(code)
        files["skill.py"] = sha256(code)
    if meta.get("has_prompt"):
        prompt = (proposal_dir / "SKILL.md").read_text()
        (active_dir / "SKILL.md").write_text(prompt)
        files["SKILL.md"] = sha256(prompt)

    manifest = {
        "name": name,
        "summary": meta["summary"],
        "description": meta["description"],
        "files": files,
        "requires": meta["requires"],
        "tools_meta": meta["tools_meta"],
        "frontmatter_permission": meta["frontmatter_permission"],
        "version": version,
        "approved_at": now_iso(),
        "approved_by": approver,
    }
    (active_dir / "manifest.json").write_text(json.dumps(manifest, indent=2))

    for secret_name in manifest["requires"].get("secrets", []):
        try:
            _add_vault_request(secret_name, reason=f"Required by skill '{name}'")
        except Exception:
            pass

    shutil.rmtree(proposal_dir, ignore_errors=True)
    return manifest


def deactivate_skill(name: str) -> bool:
    """Remove an approved skill from active/, archiving it to history first.

    Args:
        name: The skill's slug name.

    Returns:
        True if the skill existed and was deactivated.
    """
    name = slugify(name)
    active_dir = ACTIVE_DIR / name
    if not active_dir.is_dir():
        return False
    _archive_to_history(name, active_dir, suffix="-deactivated")
    shutil.rmtree(active_dir)
    return True
