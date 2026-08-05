"""Workspace tool — file and command execution in the shared workspace.

All operations are confined to the workspace directory.
In Chat mode: read-only (list, read files)
In Cowork mode: full access (read, write, delete files, run commands)

`exec` runs in the `sandbox` container (a separate container from this one,
see docker-compose.yml), not as a local subprocess -- `asyncio.create_
subprocess_shell(command, cwd=...)` confines nothing but the *starting*
directory, and this process has no cortex_data volume or vault access to
protect against a command that just `cd`s elsewhere. `read`/`write`/`list`/
`delete` stay local: they're already confined by `_resolve()`, so there's
nothing to gain from a network hop. Both this container and `sandbox` mount
the same `sandbox_workspace` volume so every op sees one consistent
workspace regardless of which side executes it.
"""

import os
import json
import asyncio
import subprocess
import shlex
from pathlib import Path

import httpx


_WORKSPACE = Path(os.environ.get("CORTEX_WORKSPACE", "/app/data/workspace"))
_SANDBOX_URL = os.environ.get("SANDBOX_URL", "http://sandbox:8104")


def _resolve(path: str) -> Path:
    """Resolve path within workspace, prevent escape."""
    p = (_WORKSPACE / path.lstrip("/")).resolve()
    if not str(p).startswith(str(_WORKSPACE.resolve())):
        raise PermissionError("Path outside workspace")
    return p


def _check_readonly():
    """Raise PermissionError if the tool is in read-only mode.

    Controlled by the CORTEX_TOOL_READ_ONLY env var (set to "1"
    in Chat mode). Write operations (write, delete) check this
    before proceeding.
    """
    if os.environ.get("CORTEX_TOOL_READ_ONLY", "0") == "1":
        raise PermissionError("Tool is read-only")


async def _run(command: str, cwd: str | None = None, timeout: int = 60) -> dict:
    """Run a shell command in the sandbox container."""
    from cortex.tools.spec import get_current_session
    async with httpx.AsyncClient(timeout=timeout + 10) as client:
        try:
            resp = await client.post(f"{_SANDBOX_URL}/exec", json={
                "command": command,
                "cwd": cwd or "/",
                "timeout": timeout,
                "session_id": get_current_session(),
            })
        except httpx.TimeoutException:
            return {"returncode": -1, "stdout": "", "stderr": "Command timed out"}
        except httpx.ConnectError as e:
            return {"returncode": -1, "stdout": "", "stderr": f"sandbox unreachable: {e}"}
        resp.raise_for_status()
        return resp.json()


async def run(params: dict) -> dict:
    """Execute a workspace operation."""
    op = params.get("op", "exec")
    _WORKSPACE.mkdir(parents=True, exist_ok=True)

    try:
        if op == "exec":
            command = params.get("command", "")
            cwd = params.get("cwd", "/")
            timeout = int(params.get("timeout", 60))
            return await _run(command, cwd, timeout)

        elif op == "read":
            path = _resolve(params.get("path", ""))
            if not path.is_file():
                return {"error": f"Not a file: {path}"}
            return {"path": str(path.relative_to(_WORKSPACE)), "content": path.read_text(errors="replace")}

        elif op == "write":
            _check_readonly()
            path = _resolve(params.get("path", ""))
            content = params.get("content", "")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
            return {"status": "ok", "path": str(path.relative_to(_WORKSPACE))}

        elif op == "delete":
            _check_readonly()
            path = _resolve(params.get("path", ""))
            if path.is_dir():
                import shutil
                shutil.rmtree(path)
            else:
                path.unlink()
            return {"status": "deleted", "path": str(path.relative_to(_WORKSPACE))}

        elif op == "list":
            path = _resolve(params.get("path", "/"))
            if not path.is_dir():
                return {"error": f"Not a directory: {path}"}
            items = []
            for child in sorted(path.iterdir()):
                items.append({
                    "name": child.name,
                    "type": "dir" if child.is_dir() else "file",
                    "size": child.stat().st_size if child.is_file() else 0,
                })
            return {"path": str(path.relative_to(_WORKSPACE)), "items": items}

        else:
            return {"error": f"Unknown op: {op}. Use: exec, read, write, delete, list"}

    except PermissionError as e:
        return {"error": str(e)}
    except Exception as e:
        return {"error": str(e)}


if __name__ == "__main__":
    import sys, base64, json as json_mod
    params = json_mod.loads(base64.b64decode(sys.argv[sys.argv.index('--params') + 1]).decode())
    result = asyncio.run(run(params))
    print(json_mod.dumps(result))
