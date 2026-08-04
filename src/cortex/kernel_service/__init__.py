"""Kernel — the trust root cortex (and its agent-controlled workspace_exec)
never gets to touch.

Runs as a separate container from the same image, with a different command
(see docker-compose.yml's `kernel` service and __main__.py). Holds the vault
password and AES-GCM crypto, and is the only writer to data/skills/active/
(a separate volume, read-only from cortex's side). See ARCHITECTURE.md's
"Trust boundary: cortex vs kernel" section for the full reasoning, and
kernel_client.py (in the top-level cortex package) for the admin-token
handshake cortex uses to reach the mutating endpoints here.

Deliberately plain FastAPI + asyncio, no new dependencies beyond what the
image already ships — this is meant to stay small and easy to audit, since
it's the one thing in the whole system a compromised agent can't route
around.
"""
