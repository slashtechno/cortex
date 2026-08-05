"""Entry point for the kernel container: `python -m cortex.kernel_service`.

Runs the CONNECT egress proxy (port 8102) and the JSON admin/vault/skills
API (port 8103, FastAPI) concurrently in one process.
"""

import asyncio
import os

import uvicorn

from cortex.kernel_service.app import app
from cortex.kernel_service.connect_proxy import serve as serve_connect_proxy


async def main() -> None:
    """Kernel entry point: runs the CONNECT proxy and FastAPI admin API concurrently.

    Port 8102: CONNECT egress proxy (domain allowlisting).
    Port 8103: JSON admin/vault/skills API.
    """
    port = int(os.environ.get("PORT", "8102"))
    config = uvicorn.Config(app, host="0.0.0.0", port=port + 1, log_level="info")
    server = uvicorn.Server(config)
    await asyncio.gather(
        serve_connect_proxy(port),
        server.serve(),
    )


if __name__ == "__main__":
    asyncio.run(main())
