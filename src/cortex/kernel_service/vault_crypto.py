"""AES-256-GCM encrypted vault, decrypted only here (kernel), never in the
cortex container. This is a straight move of what used to be
cortex/vault/__init__.py's local encrypt/decrypt — see that module's current
docstring for why it moved: workspace_exec gives the agent a full shell in
the cortex container, so anything the password lived next to there was
exfiltratable by `workspace_exec("env")` or a direct file read.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
VAULT_PATH = _DATA_DIR / "vault.json.enc"
_PASSWORD = os.environ.get("CORTEX_VAULT_PASSWORD", "")


def _derive_key(password: str, salt: bytes) -> bytes:
    import hashlib
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600_000, dklen=32)


def encrypt(secrets: dict[str, str]) -> bytes:
    if not _PASSWORD:
        raise RuntimeError("CORTEX_VAULT_PASSWORD not set")
    salt = os.urandom(16)
    nonce = os.urandom(12)
    key = _derive_key(_PASSWORD, salt)
    aesgcm = AESGCM(key)
    ciphertext = aesgcm.encrypt(nonce, json.dumps(secrets).encode(), None)
    return salt + nonce + ciphertext


def decrypt(data: bytes) -> dict[str, str]:
    if not _PASSWORD:
        raise RuntimeError("CORTEX_VAULT_PASSWORD not set")
    salt, nonce, ciphertext = data[:16], data[16:28], data[28:]
    key = _derive_key(_PASSWORD, salt)
    aesgcm = AESGCM(key)
    return json.loads(aesgcm.decrypt(nonce, ciphertext, None))


def load_vault() -> dict[str, str]:
    if not VAULT_PATH.exists():
        return {}
    return decrypt(VAULT_PATH.read_bytes())


def save_vault(secrets: dict[str, str]) -> None:
    VAULT_PATH.parent.mkdir(parents=True, exist_ok=True)
    VAULT_PATH.write_bytes(encrypt(secrets))


def get_secret(name: str) -> str | None:
    return load_vault().get(name)


def set_secret(name: str, value: str) -> None:
    vault = load_vault()
    vault[name] = value
    save_vault(vault)


def delete_secret(name: str) -> bool:
    vault = load_vault()
    if name in vault:
        del vault[name]
        save_vault(vault)
        return True
    return False
