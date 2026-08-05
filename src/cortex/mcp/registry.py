"""MCP registry — TOML-based server configuration."""

import os
from pathlib import Path
from typing import Any

try:
    import tomllib
except ImportError:
    import tomli as tomllib

import tomli_w

_DATA_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data"))
_REGISTRY_PATH = _DATA_DIR / "mcp_servers.toml"
_DEFAULT_PATH = Path(__file__).parent / "defaults.toml"


def _load_toml(path: Path) -> dict[str, Any]:
    """Load a TOML file from disk, returning an empty dict if missing."""
    if path.exists():
        with open(path, "rb") as f:
            return tomllib.load(f)
    return {}


def _save_toml(data: dict[str, Any], path: Path) -> None:
    """Write a dict to a TOML file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f:
        tomli_w.dump(data, f)


def discover_servers() -> dict[str, dict[str, Any]]:
    """Discover all MCP servers (defaults + user-configured)."""
    servers = {}

    # Load defaults
    defaults = _load_toml(_DEFAULT_PATH)
    servers.update(defaults.get("server", {}))

    # Load user overrides
    user = _load_toml(_REGISTRY_PATH)
    for name, cfg in user.get("server", {}).items():
        if cfg is False:
            servers.pop(name, None)  # Explicitly disabled
        else:
            servers[name] = {**servers.get(name, {}), **cfg}

    return servers


def register_server(name: str, config: dict[str, Any]) -> None:
    """Register a new MCP server."""
    registry = _load_toml(_REGISTRY_PATH)
    if "server" not in registry:
        registry["server"] = {}
    registry["server"][name] = config
    _save_toml(registry, _REGISTRY_PATH)


def remove_server(name: str) -> None:
    """Remove or disable an MCP server."""
    registry = _load_toml(_REGISTRY_PATH)
    if "server" in registry:
        registry["server"][name] = False  # Mark as disabled
    _save_toml(registry, _REGISTRY_PATH)


def get_server_config(name: str) -> dict[str, Any] | None:
    """Get a specific server's configuration."""
    servers = discover_servers()
    return servers.get(name)
