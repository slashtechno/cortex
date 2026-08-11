"""TOTP second factor -- always required at login once enabled. Stored in
the same auth.json as the password hash; already the file this app trusts
at the "authenticated human" level, so adding a TOTP secret to it
introduces no new exposure.

Recovery codes are the bypass for a lost/wiped authenticator: 8 single-use
codes generated at enable time, shown once, stored as bcrypt hashes (not
plaintext) so a leaked auth.json doesn't hand out working codes directly.
"""

import secrets
import bcrypt
import pyotp

from . import _load_auth, _save_auth

ISSUER = "Cortex"
_RECOVERY_CODE_COUNT = 8


def is_enabled() -> bool:
    auth = _load_auth()
    return bool(auth.get("totp_secret")) and bool(auth.get("totp_enabled"))


def pending_secret(reroll_password_ok: bool = False) -> str | None:
    """Return the not-yet-confirmed secret, generating a fresh one if none
    is pending. If TOTP is already enabled, re-rolling requires
    `reroll_password_ok=True` (the caller must have already re-verified the
    current password, same convention as disable()) -- without that, this
    returns None rather than silently flipping a working setup's
    totp_enabled to False and handing out a fresh secret to whoever merely
    holds a session cookie."""
    auth = _load_auth()
    if auth.get("totp_secret") and not auth.get("totp_enabled"):
        return auth["totp_secret"]
    if auth.get("totp_enabled") and not reroll_password_ok:
        return None
    secret = pyotp.random_base32()
    auth["totp_secret"] = secret
    auth["totp_enabled"] = False
    _save_auth(auth)
    return secret


def provisioning_uri(secret: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name="admin", issuer_name=ISSUER)


def confirm(code: str) -> list[str] | None:
    """Verify `code` against the pending secret; if valid, enable TOTP and
    mint a fresh set of recovery codes (returned once, in plaintext -- only
    their bcrypt hashes are persisted)."""
    auth = _load_auth()
    secret = auth.get("totp_secret")
    if not secret or not code:
        return None
    if not pyotp.TOTP(secret).verify(code.strip(), valid_window=1):
        return None
    auth["totp_enabled"] = True
    codes = [secrets.token_hex(5) for _ in range(_RECOVERY_CODE_COUNT)]
    auth["recovery_code_hashes"] = [
        bcrypt.hashpw(c.encode(), bcrypt.gensalt()).decode() for c in codes
    ]
    _save_auth(auth)
    return codes


def verify(code: str) -> bool:
    """Verify a live TOTP code (not a recovery code -- see verify_recovery_code)."""
    auth = _load_auth()
    if not auth.get("totp_enabled"):
        return False
    secret = auth.get("totp_secret")
    if not secret or not code:
        return False
    return pyotp.TOTP(secret).verify(code.strip(), valid_window=1)


def verify_recovery_code(code: str) -> bool:
    """Consume a recovery code if it matches -- single-use, removed on success."""
    auth = _load_auth()
    if not auth.get("totp_enabled") or not code:
        return False
    hashes = auth.get("recovery_code_hashes", [])
    code_bytes = code.strip().encode()
    for i, h in enumerate(hashes):
        if bcrypt.checkpw(code_bytes, h.encode()):
            hashes.pop(i)
            auth["recovery_code_hashes"] = hashes
            _save_auth(auth)
            return True
    return False


def remaining_recovery_codes() -> int:
    return len(_load_auth().get("recovery_code_hashes", []))


def status() -> tuple[bool, int]:
    """(is_enabled, remaining_recovery_codes) in a single auth.json read --
    for callers (like the Settings page) that want both at once."""
    auth = _load_auth()
    enabled = bool(auth.get("totp_secret")) and bool(auth.get("totp_enabled"))
    return enabled, len(auth.get("recovery_code_hashes", []))


def disable(password_ok: bool) -> bool:
    """Disable TOTP. Caller must have already re-verified the password --
    passed in as `password_ok` rather than re-checked here, since that check
    belongs at the route layer alongside the request's other auth context."""
    if not password_ok:
        return False
    auth = _load_auth()
    auth.pop("totp_secret", None)
    auth.pop("totp_enabled", None)
    auth.pop("recovery_code_hashes", None)
    _save_auth(auth)
    return True
