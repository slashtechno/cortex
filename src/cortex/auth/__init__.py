"""JWT + bcrypt auth. Single user for now, multi-user ready.

The JWT signing secret is generated fresh in process memory on every start
and never persisted to disk — sessions don't survive a container restart.
This is intentional: auth.json lives on the same volume workspace_exec can
read, so a persisted signing secret would let the agent forge a session JWT
and call any require_user-gated route (skills approve/reject, vault admin)
as the authenticated human via a single http_request call, no shell exploit
needed. The cost is sessions don't survive a restart — an acceptable
trade-off, matching the bootstrap-token pattern used for the kernel admin
handshake.
"""

import os
import json
import hashlib
import secrets
from pathlib import Path
from datetime import datetime, timedelta, timezone

try:
    import bcrypt
    HAS_BCRYPT = True
except ImportError:
    HAS_BCRYPT = False

try:
    import jwt as pyjwt
    HAS_JWT = True
except ImportError:
    HAS_JWT = False

_AUTH_PATH = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data")) / "auth.json"

# Generated once per process start, held only in memory -- never written to
# auth.json. auth.json lives on the same volume workspace_exec can read, so a
# persisted signing secret would let the agent forge a session JWT and call
# any require_user-gated route (skills approve/reject, vault admin) as the
# authenticated human via a single http_request call, no shell exploit
# needed. The cost is sessions don't survive a container restart -- an
# acceptable trade-off, matching the bootstrap-token pattern used for the
# kernel admin handshake.
_JWT_SECRET = secrets.token_hex(32)


def _get_jwt_secret() -> str:
    return _JWT_SECRET


def _load_auth() -> dict:
    """Load auth.json from disk."""
    if _AUTH_PATH.exists():
        return json.loads(_AUTH_PATH.read_text())
    return {}


def _save_auth(auth: dict) -> None:
    """Persist auth.json to disk."""
    _AUTH_PATH.parent.mkdir(parents=True, exist_ok=True)
    _AUTH_PATH.write_text(json.dumps(auth, indent=2))


def init(password: str | None = None) -> tuple[str, bool]:
    """Initialize auth. Returns the effective password and whether it was
    freshly generated this call.

    If a password is provided, it's hashed and stored. If not, a plaintext
    "password" key in auth.json is consumed the same way if present, else a
    random one is generated the first time and reused on every later call
    so restarts don't churn it.

    Args:
        password: Optional explicit password (e.g. CORTEX_PASSWORD_OVERRIDE).

    Returns:
        (effective_password, was_freshly_generated). was_freshly_generated
        is True only the one call that actually mints a new random
        password — callers that log/print it (main.py's startup banner)
        should gate on this, not on "password argument was falsy," or
        they'll reprint a stale password (or a placeholder string) on
        every subsequent restart.
    """
    auth = _load_auth()
    auth.pop("jwt_secret", None)  # stale field from before the in-memory-only fix; drop it if present
    was_generated = False

    # One-time manual override: a plaintext "password" key gets hashed in and
    # deleted on next boot, unlike CORTEX_PASSWORD_OVERRIDE it won't keep
    # re-applying. An explicit password argument still wins if both are set.
    manual = auth.pop("password", None)
    if manual and not password:
        password = manual

    if password:
        if HAS_BCRYPT:
            auth["password_hash"] = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
        else:
            auth["password_hash"] = hashlib.sha256(password.encode()).hexdigest()
        auth["initialized"] = True
        auth.pop("_generated_password", None)  # clear any auto-generated one
    elif not auth.get("password_hash"):
        # Generate a random password
        password = secrets.token_urlsafe(16)
        if HAS_BCRYPT:
            auth["password_hash"] = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
        else:
            auth["password_hash"] = hashlib.sha256(password.encode()).hexdigest()
        auth["initialized"] = True
        auth["_generated_password"] = password
        was_generated = True
    elif auth.get("_generated_password"):
        password = auth["_generated_password"]
    else:
        password = "(set via Settings -> Password, or CORTEX_PASSWORD_OVERRIDE env var)"

    _save_auth(auth)
    return password, was_generated


def clear_generated_password_display() -> None:
    """Stop showing the generated password on the login page.

    Called once, right after the first successful login. Only removes the
    plaintext copy of the password kept around solely so /login could
    display it under "First boot" -- the password_hash used to actually
    verify logins is untouched, so the password itself keeps working.
    """
    auth = _load_auth()
    if auth.pop("_generated_password", None) is not None:
        _save_auth(auth)


def verify(password: str) -> bool:
    """Verify a password against the stored hash.

    Args:
        password: The password to verify.

    Returns:
        True if the password matches the stored hash.
    """
    auth = _load_auth()
    stored = auth.get("password_hash", "")
    if not stored:
        return False
    if HAS_BCRYPT:
        return bcrypt.checkpw(password.encode(), stored.encode())
    return hashlib.sha256(password.encode()).hexdigest() == stored


def create_token() -> str:
    """Create a JWT token for the current session.

    Returns:
        A signed JWT string valid for 24 hours.
    """
    if not HAS_JWT:
        raise RuntimeError("PyJWT not installed")
    secret = _get_jwt_secret()
    payload = {
        "sub": "user",
        "iat": datetime.now(timezone.utc),
        "exp": datetime.now(timezone.utc) + timedelta(hours=24),
    }
    return pyjwt.encode(payload, secret, algorithm="HS256")


def verify_token(token: str) -> bool:
    """Verify a JWT token.

    Args:
        token: The JWT string to verify.

    Returns:
        True if the token is valid and not expired.
    """
    if not HAS_JWT:
        return False
    try:
        secret = _get_jwt_secret()
        pyjwt.decode(token, secret, algorithms=["HS256"])
        return True
    except Exception:
        return False
