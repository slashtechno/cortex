"""Cortex — full-stack autonomous agent.

Top-level package. The FastAPI app is in cortex.main; the agent loop is in
cortex.agent; the trust-root services (vault, skill approval, egress proxy)
live in cortex.kernel_service. See ARCHITECTURE.md for the three-container
trust-boundary layout (cortex / kernel / sandbox).
"""
