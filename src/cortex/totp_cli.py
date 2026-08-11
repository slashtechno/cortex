"""`cortex-totp` -- prints this instance's current TOTP login code, refreshing
until Ctrl+C.

Reads auth.json directly -- no new trust boundary, since whoever can read
that file already has the password hash, recovery-code hashes, and the JWT
signing secret; this just gives a local view of a secret you already fully
control, the same thing an authenticator app would show.
"""
import json
import os
import sys
import time
from pathlib import Path

import pyotp

STEP = 30


def totp(secret_b32: str) -> tuple[str, int]:
    now = int(time.time())
    return pyotp.TOTP(secret_b32).now(), STEP - (now % STEP)


def _find_auth_json() -> Path:
    """CORTEX_DATA_DIR/auth.json if set (matches how cortex itself resolves
    it); otherwise guess -- ./data/auth.json covers `uv run cortex-totp`
    from the repo root on the host, /app/data/auth.json covers running
    inside the container (`docker compose exec cortex cortex-totp`)."""
    env = os.environ.get("CORTEX_DATA_DIR")
    if env:
        return Path(env) / "auth.json"
    for candidate in (Path("data/auth.json"), Path("/app/data/auth.json")):
        if candidate.exists():
            return candidate
    return Path("data/auth.json")


def main() -> None:
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else _find_auth_json()
    if not path.exists():
        print(f"Can't find auth.json (looked at {path}). Pass its path explicitly:\n"
              f"  cortex-totp path/to/data/auth.json", file=sys.stderr)
        sys.exit(1)
    auth = json.loads(path.read_text())

    if not auth.get("totp_enabled") or not auth.get("totp_secret"):
        print("2FA isn't enabled for this instance (Settings -> Two-factor authentication).",
              file=sys.stderr)
        sys.exit(1)

    secret = auth["totp_secret"]
    try:
        while True:
            code, remaining = totp(secret)
            bar = "#" * remaining + "." * (STEP - remaining)
            print(f"\r{code}   [{bar}] {remaining:2d}s", end="", flush=True)
            time.sleep(1)
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
