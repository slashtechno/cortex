"""AES-256-GCM encrypted secret vault with PBKDF2-HMAC-SHA256 key derivation.

The vault is a JSON file encrypted at rest. The password is provided via
CORTEX_VAULT_PASSWORD env var. The egress proxy decrypts the vault in memory
and serves secrets to tools over its vault API at call time.

The agent (LLM) never sees the raw secret values.
"""

import os
import json
import base64
import hashlib
from pathlib import Path

# Use cryptography for AES-256-GCM
try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    HAS_CRYPTO = True
except ImportError:
    HAS_CRYPTO = False

_VAULT_PATH = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data")) / "vault.json.enc"
_PASSWORD = os.environ.get("CORTEX_VAULT_PASSWORD", "")


def _derive_key(password: str, salt: bytes) -> bytes:
    """Derive a 256-bit AES key via PBKDF2-HMAC-SHA256 (600k iterations).

    Matches the Node-side derivation in proxies/egress.mjs exactly — both
    sides must agree on the KDF for the vault to be portable between them.
    """
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600_000, dklen=32)


def encrypt(secrets: dict[str, str]) -> bytes:
    """Encrypt secrets dict to vault bytes."""
    if not HAS_CRYPTO:
        raise RuntimeError("cryptography library not installed")
    if not _PASSWORD:
        raise RuntimeError("CORTEX_VAULT_PASSWORD not set")

    salt = os.urandom(16)
    nonce = os.urandom(12)
    key = _derive_key(_PASSWORD, salt)

    aesgcm = AESGCM(key)
    plaintext = json.dumps(secrets).encode()
    ciphertext = aesgcm.encrypt(nonce, plaintext, None)

    # Format: salt (16) + nonce (12) + ciphertext
    return salt + nonce + ciphertext


def decrypt(data: bytes) -> dict[str, str]:
    """Decrypt vault bytes to secrets dict."""
    if not HAS_CRYPTO:
        raise RuntimeError("cryptography library not installed")
    if not _PASSWORD:
        raise RuntimeError("CORTEX_VAULT_PASSWORD not set")

    salt = data[:16]
    nonce = data[16:28]
    ciphertext = data[28:]

    key = _derive_key(_PASSWORD, salt)
    aesgcm = AESGCM(key)
    plaintext = aesgcm.decrypt(nonce, ciphertext, None)
    return json.loads(plaintext)


def load_vault() -> dict[str, str]:
    """Load and decrypt the vault from disk."""
    if not _VAULT_PATH.exists():
        return {}
    raw = _VAULT_PATH.read_bytes()
    return decrypt(raw)


def save_vault(secrets: dict[str, str]) -> None:
    """Encrypt and save the vault to disk."""
    _VAULT_PATH.parent.mkdir(parents=True, exist_ok=True)
    raw = encrypt(secrets)
    _VAULT_PATH.write_bytes(raw)


def get_secret(name: str) -> str | None:
    """Get a single secret from the vault (for the tool executor)."""
    vault = load_vault()
    return vault.get(name)


def set_secret(name: str, value: str) -> None:
    """Set a single secret in the vault (from the web UI)."""
    vault = load_vault()
    vault[name] = value
    save_vault(vault)


def delete_secret(name: str) -> bool:
    """Delete a secret from the vault. Returns True if it existed."""
    vault = load_vault()
    if name in vault:
        del vault[name]
        save_vault(vault)
        return True
    return False
