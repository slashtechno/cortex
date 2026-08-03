"""TOML config loader — merges default config.toml with data/config.toml."""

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
    if path.exists():
        with open(path, "rb") as f:
            return tomllib.load(f)
    return {}


def load() -> dict[str, Any]:
    """Load config, merging runtime overrides on top of defaults."""
    cfg = _load_toml(_DEFAULT_CONFIG)
    runtime = _load_toml(_RUNTIME_CONFIG)
    _deep_merge(cfg, runtime)
    return cfg


def save(cfg: dict[str, Any]) -> None:
    """Save runtime config (only the overrides section)."""
    _RUNTIME_CONFIG.parent.mkdir(parents=True, exist_ok=True)
    with open(_RUNTIME_CONFIG, "wb") as f:
        tomli_w.dump(cfg, f)


def _deep_merge(base: dict, override: dict) -> None:
    for k, v in override.items():
        if k in base and isinstance(base[k], dict) and isinstance(v, dict):
            _deep_merge(base[k], v)
        else:
            base[k] = v
