"""Sandbox server — executes commands and manages files in a safe container.

Provides an HTTP API for the cortex agent to:
- Run shell commands
- Read/write files
- List directories

All operations are confined to /workspace.
"""

import asyncio
import json
import os
import subprocess
from pathlib import Path

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI(title="Sandbox")

WORKSPACE = Path("/workspace")
WORKSPACE.mkdir(parents=True, exist_ok=True)


class ExecRequest(BaseModel):
    command: str
    cwd: str = "/workspace"
    timeout: int = 60


class WriteRequest(BaseModel):
    path: str
    content: str


class ReadRequest(BaseModel):
    path: str


class ListRequest(BaseModel):
    path: str = "/workspace"


def _safe_path(path: str) -> Path:
    """Resolve a path relative to /workspace, preventing escape."""
    p = (WORKSPACE / path).resolve()
    if not str(p).startswith(str(WORKSPACE.resolve())):
        raise HTTPException(403, "Path outside workspace")
    return p


@app.post("/exec")
async def exec_cmd(req: ExecRequest):
    """Run a shell command in the sandbox."""
    cwd = _safe_path(req.cwd) if req.cwd else WORKSPACE
    try:
        proc = await asyncio.create_subprocess_shell(
            req.command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=str(cwd),
        )
        stdout, stderr = await asyncio.wait_for(
            proc.communicate(), timeout=req.timeout
        )
        return {
            "returncode": proc.returncode,
            "stdout": stdout.decode(errors="replace"),
            "stderr": stderr.decode(errors="replace"),
        }
    except asyncio.TimeoutError:
        return {"returncode": -1, "stdout": "", "stderr": "Command timed out"}
    except Exception as e:
        return {"returncode": -1, "stdout": "", "stderr": str(e)}


@app.post("/write")
async def write_file(req: WriteRequest):
    """Write content to a file in the workspace."""
    path = _safe_path(req.path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(req.content)
    return {"status": "ok", "path": str(path.relative_to(WORKSPACE))}


@app.post("/read")
async def read_file(req: ReadRequest):
    """Read a file from the workspace."""
    path = _safe_path(req.path)
    if not path.exists():
        raise HTTPException(404, "File not found")
    if not path.is_file():
        raise HTTPException(400, "Not a file")
    return {
        "path": str(path.relative_to(WORKSPACE)),
        "content": path.read_text(errors="replace"),
    }


@app.post("/list")
async def list_dir(req: ListRequest):
    """List contents of a directory in the workspace."""
    path = _safe_path(req.path)
    if not path.exists():
        raise HTTPException(404, "Path not found")
    if not path.is_dir():
        raise HTTPException(400, "Not a directory")

    items = []
    for child in sorted(path.iterdir()):
        items.append({
            "name": child.name,
            "type": "dir" if child.is_dir() else "file",
            "size": child.stat().st_size if child.is_file() else 0,
        })
    return {"path": str(path.relative_to(WORKSPACE)), "items": items}


@app.post("/delete")
async def delete_path(req: ReadRequest):
    """Delete a file or directory from the workspace."""
    path = _safe_path(req.path)
    if not path.exists():
        raise HTTPException(404, "Path not found")
    if path.is_dir():
        import shutil
        shutil.rmtree(path)
    else:
        path.unlink()
    return {"status": "deleted", "path": str(path.relative_to(WORKSPACE))}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8103)
