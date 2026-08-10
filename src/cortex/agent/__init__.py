"""Agent — LangChain v1 create_agent for Ollama Cloud.

Uses langchain.agents.create_agent with:
  - ChatOpenAI pointing at https://ollama.com/v1 (Ollama Cloud, DeepSeek V4)
  - @tool decorated built-ins + MCP tools from langchain-mcp-adapters
  - JsonCheckpointer for file-based conversation memory (thread_id = session_id)
  - astream_events(version='v2') to surface tool calls to the UI via polling

LangGraph manages the entire tool-calling loop; we just build the agent and
stream events.

Split (Phase 3 of the maintainability refactor, see
claude-plans/vectorized-purring-turtle.md) into state.py (SSE queues +
checkpointer singleton), prompt.py (system prompt), models.py (model
resolution/capabilities), streaming.py (_drain_astream_events), and loop.py
(AgentLoop). This module re-exports the public surface external callers
already depend on (web/routes/settings.py, classifier.py, web/components.py,
web/routes/deps.py, main.py, agent/tools.py) so those imports keep working
unchanged. New same-package code should import from the submodules directly.
"""

from cortex.agent.loop import AgentLoop, get_agent
from cortex.agent.state import get_event_queue, remove_event_queue, has_event_queue, get_checkpointer
from cortex.agent.models import (
    is_ollama_cloud,
    list_ollama_models,
    get_model_capabilities,
    get_model_context_length,
    output_token_tiers,
    warm_model_caches,
    _resolve_model_api_key,
    _supports_vision,
)

__all__ = [
    "AgentLoop", "get_agent",
    "get_event_queue", "remove_event_queue", "has_event_queue", "get_checkpointer",
    "is_ollama_cloud", "list_ollama_models", "get_model_capabilities",
    "get_model_context_length", "output_token_tiers", "warm_model_caches",
]
