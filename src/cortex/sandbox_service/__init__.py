"""sandbox — runs every raw, agent-directed shell command (workspace_exec).

A separate container from `cortex`, not just a separate OS user inside it:
nothing sensitive lives here (no app source, no cortex_data volume, no
vault/admin-token access), so `dangerous`-tier shell access is bounded by
the container boundary itself, not by in-container file permissions. See
ARCHITECTURE.md / the cortex repo's docker-compose.yml comment block for the
three-container trust-boundary layout (cortex / kernel / sandbox).

One route, no auth beyond normal internal-network placement -- this process
holds no secrets and runs commands at the same privilege the agent already
has in `dangerous` tier, so there's nothing here worth an admin-token gate
(contrast with kernel's admin routes, which guard the vault and skill
approvals).
"""

import asyncio
import os
from pathlib import Path

from fastapi import FastAPI
from pydantic import BaseModel

_WORKSPACE = Path(os.environ.get("SANDBOX_WORKSPACE", "/workspace"))

app = FastAPI()


class ExecRequest(BaseModel):
    command: str
    cwd: str = "/"
    timeout: int = 60
    session_id: str = ""


@app.post("/exec")
async def exec_command(req: ExecRequest) -> dict:
    _WORKSPACE.mkdir(parents=True, exist_ok=True)
    cwd = (_WORKSPACE / req.cwd.lstrip("/")).resolve()
    if not str(cwd).startswith(str(_WORKSPACE.resolve())):
        return {"returncode": -1, "stdout": "", "stderr": "cwd outside workspace"}
    cwd.mkdir(parents=True, exist_ok=True)

    env = dict(os.environ)
    if req.session_id:
        proxy = f"http://{req.session_id}@kernel:8102"
        env["HTTPS_PROXY"] = proxy
        env["HTTP_PROXY"] = proxy

    try:
        proc = await asyncio.create_subprocess_shell(
            req.command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=str(cwd),
            env=env,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=req.timeout)
        return {
            "returncode": proc.returncode,
            "stdout": stdout.decode(errors="replace"),
            "stderr": stderr.decode(errors="replace"),
        }
    except asyncio.TimeoutError:
        proc.kill()
        return {"returncode": -1, "stdout": "", "stderr": f"Command timed out after {req.timeout}s"}
    except Exception as e:
        return {"returncode": -1, "stdout": "", "stderr": str(e)}
