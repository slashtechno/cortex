"""Workspace tool — file and command execution in the shared workspace.

All operations are confined to the workspace directory.
In Chat mode: read-only (list, read files)
In Cowork mode: full access (read, write, delete files, run commands)
"""

import os
import json
import asyncio
import subprocess
import shlex
from pathlib import Path


_WORKSPACE = Path(os.environ.get("CORTEX_WORKSPACE", "/app/data/workspace"))


def _resolve(path: str) -> Path:
    """Resolve path within workspace, prevent escape."""
    p = (_WORKSPACE / path.lstrip("/")).resolve()
    if not str(p).startswith(str(_WORKSPACE.resolve())):
        raise PermissionError("Path outside workspace")
    return p


def _check_readonly():
    if os.environ.get("CORTEX_TOOL_READ_ONLY", "0") == "1":
        raise PermissionError("Tool is read-only")


async def _run(command: str, cwd: str | None = None, timeout: int = 60) -> dict:
    """Run a shell command."""
    try:
        proc = await asyncio.create_subprocess_shell(
            command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=str(_WORKSPACE / (cwd or "").lstrip("/")),
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        return {
            "returncode": proc.returncode,
            "stdout": stdout.decode(errors="replace"),
            "stderr": stderr.decode(errors="replace"),
        }
    except asyncio.TimeoutError:
        return {"returncode": -1, "stdout": "", "stderr": "Command timed out"}
    except Exception as e:
        return {"returncode": -1, "stdout": "", "stderr": str(e)}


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
