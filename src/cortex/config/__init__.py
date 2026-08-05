"""TOML config loader — merges default config.toml with data/config.toml.

The image ships a default config.toml with sensible defaults. Runtime
overrides are written to data/config.toml (persisted in the Docker volume)
and merged on top of defaults at load time. The Settings UI reads and writes
the runtime file; the agent reads the merged result.
"""

import os
from pathlib import Path
from typing import Any

try:
    import tomllib  # Python 3.11+
except ImportError:
    import tomli as tomllib  # fallback

import tomli_w

_CONFIG_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_DEFAULT_CONFIG = Path("/app/config.toml")
_RUNTIME_CONFIG = _CONFIG_DIR / "config.toml"


def _load_toml(path: Path) -> dict[str, Any]:
    """Load a TOML file, returning an empty dict if it doesn't exist."""
    if path.exists():
        with open(path, "rb") as f:
            return tomllib.load(f)
    return {}


def load() -> dict[str, Any]:
    """Load config, merging runtime overrides on top of defaults.

    Returns:
        A merged dict with runtime values overriding defaults.
    """
    cfg = _load_toml(_DEFAULT_CONFIG)
    runtime = _load_toml(_RUNTIME_CONFIG)
    _deep_merge(cfg, runtime)
    return cfg


def save(cfg: dict[str, Any]) -> None:
    """Save runtime config (only the overrides section).

    Args:
        cfg: The full config dict to persist as TOML.
    """
    _RUNTIME_CONFIG.parent.mkdir(parents=True, exist_ok=True)
    with open(_RUNTIME_CONFIG, "wb") as f:
        tomli_w.dump(cfg, f)


def _deep_merge(base: dict, override: dict) -> None:
    """Recursively merge override into base (mutates base in place)."""
    for k, v in override.items():
        if k in base and isinstance(base[k], dict) and isinstance(v, dict):
            _deep_merge(base[k], v)
        else:
            base[k] = v
