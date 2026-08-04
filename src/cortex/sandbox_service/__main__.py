"""Entry point for the sandbox container: `python -m cortex.sandbox_service`."""

import os

import uvicorn

from cortex.sandbox_service import app


def main() -> None:
    port = int(os.environ.get("PORT", "8104"))
    uvicorn.run(app, host="0.0.0.0", port=port, log_level="info")


if __name__ == "__main__":
    main()
