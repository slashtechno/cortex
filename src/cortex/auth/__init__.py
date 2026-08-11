"""JWT + bcrypt auth. Single user for now, multi-user ready.

The JWT signing secret is persisted to auth.json and reused across restarts
(a CORTEX_JWT_SECRET_OVERRIDE env var overrides it, for ops that want to
inject/rotate it explicitly -- same naming/force-every-boot semantics as
CORTEX_PASSWORD_OVERRIDE). This used to be generated fresh in memory every process
start specifically to keep it out of auth.json, because auth.json lives on
the same volume workspace_exec could read -- letting the LLM-directed agent
forge a session JWT and call any require_user-gated route as the
authenticated human, no shell exploit needed. That path no longer exists:
workspace_exec now runs entirely inside the `sandbox` container, which does
not mount the `cortex` data volume at all (see docker-compose.yml) -- so
nothing autonomous the agent can trigger can reach auth.json. The trade-off
this used to buy (sessions don't survive a restart) was pure cost with no
remaining benefit, and cost real usability every time the container
restarted. See ARCHITECTURE.md / commit history for the isolation refactor
that closed the original hole; if a future change reintroduces a path from
agent-directed code to this data volume, revisit this.
"""

import os
import json
import bcrypt
import secrets
import time
from pathlib import Path
from datetime import datetime, timedelta, timezone

try:
    import jwt as pyjwt
    HAS_JWT = True
except ImportError:
    HAS_JWT = False

_AUTH_PATH = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data")) / "auth.json"


def _get_jwt_secret() -> str:
    """The JWT signing secret -- env override, else persisted in auth.json.

    Generated once and cached in-process (not re-read from disk on every
    call) since it never changes without a restart or an explicit env
    override.
    """
    global _jwt_secret_cache
    override = os.environ.get("CORTEX_JWT_SECRET_OVERRIDE")
    if override:
        return override
    if _jwt_secret_cache is not None:
        return _jwt_secret_cache
    auth = _load_auth()
    secret = auth.get("jwt_secret")
    if not secret:
        secret = secrets.token_hex(32)
        auth["jwt_secret"] = secret
        _save_auth(auth)
    _jwt_secret_cache = secret
    return secret


_jwt_secret_cache: str | None = None


def _load_auth() -> dict:
    """Load auth.json from disk."""
    if _AUTH_PATH.exists():
        return json.loads(_AUTH_PATH.read_text())
    return {}


def _save_auth(auth: dict) -> None:
    """Persist auth.json to disk, 0600 and atomically (temp file + rename)
    so a crash mid-write can never leave a truncated/corrupt file behind."""
    _AUTH_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = _AUTH_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(auth, indent=2))
    tmp.chmod(0o600)
    tmp.replace(_AUTH_PATH)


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
    was_generated = False

    # One-time manual override: a plaintext "password" key gets hashed in and
    # deleted on next boot, unlike CORTEX_PASSWORD_OVERRIDE it won't keep
    # re-applying. An explicit password argument still wins if both are set.
    manual = auth.pop("password", None)
    if manual and not password:
        password = manual

    if password:
        auth["password_hash"] = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
        auth["initialized"] = True
        auth.pop("_generated_password", None)  # clear any auto-generated one
    elif not auth.get("password_hash"):
        # Generate a random password
        password = secrets.token_urlsafe(16)
        auth["password_hash"] = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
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
    return bcrypt.checkpw(password.encode(), stored.encode())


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
        "purpose": "session",
        "iat": datetime.now(timezone.utc),
        "exp": datetime.now(timezone.utc) + timedelta(hours=24),
    }
    return pyjwt.encode(payload, secret, algorithm="HS256")


def verify_token(token: str) -> bool:
    """Verify a session JWT token.

    Args:
        token: The JWT string to verify.

    Returns:
        True if the token is valid, not expired, and actually a session
        token -- not, say, a "remember this browser" trust token (see
        create_trust_token() below), which is signed with the same secret
        but must never authenticate a request on its own. `purpose`
        defaults to "session" on read so tokens issued before this field
        existed still verify.
    """
    if not HAS_JWT:
        return False
    try:
        secret = _get_jwt_secret()
        payload = pyjwt.decode(token, secret, algorithms=["HS256"])
        return payload.get("purpose", "session") == "session"
    except Exception:
        return False


# ── "Remember this browser" (TOTP bypass) ───────────────────────────────
#
# A separate, longer-lived signed token -- not the session token itself --
# stored in its own cookie. Verifying a TOTP code once on a given browser
# sets this; future logins from that same browser skip the TOTP prompt
# (password still required) until it expires. No server-side state: the
# `purpose` claim keeps it from being usable as a session token even though
# it's signed with the same secret, and there's nothing to revoke it early
# from Settings -- see FUTURE.md.
_TRUST_DAYS = 30


def create_trust_token() -> str:
    if not HAS_JWT:
        raise RuntimeError("PyJWT not installed")
    payload = {
        "purpose": "totp_trust",
        "iat": datetime.now(timezone.utc),
        "exp": datetime.now(timezone.utc) + timedelta(days=_TRUST_DAYS),
    }
    return pyjwt.encode(payload, _get_jwt_secret(), algorithm="HS256")


def verify_trust_token(token: str) -> bool:
    if not HAS_JWT or not token:
        return False
    try:
        payload = pyjwt.decode(token, _get_jwt_secret(), algorithms=["HS256"])
        return payload.get("purpose") == "totp_trust"
    except Exception:
        return False


# ── Login rate limiting ──────────────────────────────────────────────────
#
# In-memory only (not persisted) -- a restart clearing the counters is an
# acceptable reset for a brute-force guard, and this is exactly the kind of
# state that shouldn't survive on disk (no benefit, only adds a file to
# manage). Keyed by client IP so one abusive source can't lock the real
# owner out from theirs, but capped in size so a spoofed-IP flood can't grow
# this dict unboundedly.
_MAX_TRACKED_IPS = 1000
_failed_attempts: dict[str, list[float]] = {}
_WINDOW_SECONDS = 15 * 60
_MAX_ATTEMPTS = 5


def rate_limited(ip: str) -> int:
    """Seconds until this IP may try again, or 0 if it's not currently limited."""
    now = time.time()
    attempts = [t for t in _failed_attempts.get(ip, []) if now - t < _WINDOW_SECONDS]
    _failed_attempts[ip] = attempts
    if len(attempts) < _MAX_ATTEMPTS:
        return 0
    return int(_WINDOW_SECONDS - (now - attempts[0]))


def record_failed_attempt(ip: str) -> None:
    if ip not in _failed_attempts and len(_failed_attempts) >= _MAX_TRACKED_IPS:
        # Drop an arbitrary entry rather than let this grow forever under a
        # distributed/spoofed-source flood -- an approximate cap beats none.
        _failed_attempts.pop(next(iter(_failed_attempts)), None)
    _failed_attempts.setdefault(ip, []).append(time.time())


def clear_failed_attempts(ip: str) -> None:
    _failed_attempts.pop(ip, None)
