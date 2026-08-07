"""Agent — LangChain v1 create_agent for Ollama Cloud.

Uses langchain.agents.create_agent with:
  - ChatOpenAI pointing at https://ollama.com/v1 (Ollama Cloud, DeepSeek V4)
  - @tool decorated built-ins + MCP tools from langchain-mcp-adapters
  - JsonCheckpointer for file-based conversation memory (thread_id = session_id)
  - astream_events(version='v2') to surface tool calls to the UI via polling

LangGraph manages the entire tool-calling loop; we just build the agent and
stream events.
"""

from __future__ import annotations

import asyncio
import json
import re
import sys
import time
from datetime import datetime, timezone
from typing import Any

import httpx
from langchain.agents import create_agent
from langchain_openai import ChatOpenAI
from langchain_core.messages import HumanMessage
from langgraph.checkpoint.memory import InMemorySaver

from cortex import kernel_client
from cortex.config import load as load_config
from cortex.memory import (
    append_session_event,
    create_session,
    get_facts,
    rename_session,
    touch_session,
)
from cortex.agent.checkpointer import JsonCheckpointer
from cortex.tools.spec import ToolSpec, set_current_session, set_current_model, set_current_user, set_current_goal
from cortex.agent.tools import get_builtin_specs, get_builtin_tools
from cortex.agent.mcp import load_mcp_tools
# Imported lazily inside _process_message, not at module level: cortex.skills.registry
# itself imports from cortex.agent.tools, so importing it here at module scope while
# this module is still initializing creates a circular import.


# ── SSE Event Bus ──────────────────────────────────────────────────────────────
# In-memory queues for streaming agent events to the UI via SSE.
_event_queues: dict[str, asyncio.Queue] = {}


def get_event_queue(session_id: str) -> asyncio.Queue:
    """Get or create an SSE event queue for a session.

    Each run gets its own queue (keyed by stream_id, not session_id) so
    concurrent runs on the same session produce independent SSE streams.
    """
    if session_id not in _event_queues:
        _event_queues[session_id] = asyncio.Queue()
    return _event_queues[session_id]


def remove_event_queue(session_id: str) -> None:
    """Remove the SSE event queue for a session.

    Called from chat_stream's finally block so queues don't accumulate
    on long-running servers.
    """
    _event_queues.pop(session_id, None)


def has_event_queue(stream_id: str) -> bool:
    """Check whether an SSE event queue exists for the given stream_id.

    Used by chat_page to detect an in-progress agent run and render a
    reconnecting SSE div on page reload.
    """
    return stream_id in _event_queues


# Singleton checkpointer (file-backed, shared across runs)
_checkpointer: JsonCheckpointer | None = None


def get_checkpointer() -> JsonCheckpointer:
    """Return the shared file-backed checkpointer singleton.

    Created once and reused across all sessions/runs so LangGraph state
    (checkpoints, pending writes) is consistent within one process.
    """
    global _checkpointer
    if _checkpointer is None:
        _checkpointer = JsonCheckpointer()
    return _checkpointer


def _get_api_key() -> str:
    """Fetch OLLAMA_TOKEN from the vault API at call time, authorized as the
    agent-core built-in caller (see BUILTIN_SECRET_ALLOWLIST in
    kernel_service/app.py). No env-var fallback -- see cortex.vault's
    docstring for why that was removed.

    Used specifically for calls that always hit ollama.com regardless of
    the configured [model] base_url (list_ollama_models, get_model_context_length's
    catalog lookups) -- see _resolve_model_api_key for the base_url-aware
    resolver _build_model actually uses for inference calls.
    """
    try:
        resp = httpx.get(
            "http://kernel:8103/vault",
            params={"name": "OLLAMA_TOKEN", "builtin": "agent_core"},
            headers=kernel_client.admin_headers(),
            timeout=10,
        )
        if resp.status_code == 200:
            val = resp.json().get("value")
            if val:
                return val
    except Exception:
        pass
    return ""


def is_ollama_cloud(base_url: str) -> bool:
    """True if base_url's host is exactly ollama.com or a subdomain of it.

    Hostname-exact, not substring -- "ollama.com" in base_url would also
    match an attacker-registered host like "ollama.com.evil.net" or
    "notollama.com.example.com", which would route the real OLLAMA_TOKEN
    vault credential to a domain that isn't actually Ollama Cloud. Shared
    by _resolve_model_api_key below and cortex.web.routes.settings (which
    makes the same "is this Ollama Cloud" decision for the UI and for
    picking which vault secret name to write to on save)."""
    from urllib.parse import urlparse
    host = (urlparse(base_url).hostname or "").lower().rstrip(".")
    return host == "ollama.com" or host.endswith(".ollama.com")


def _resolve_model_api_key(base_url: str) -> str:
    """API key for the *configured* [model] provider, which may not be
    Ollama Cloud -- Cortex is meant to work with any OpenAI-compatible
    endpoint (see config.toml's [model] block), not just ollama.com.

    ollama.com keeps using the real OLLAMA_TOKEN vault secret (_get_api_key).
    Any other base_url uses the MODEL_API_KEY vault secret if the user has
    set one (Settings -> Model -> API Key), or a harmless placeholder if
    not -- most self-hosted/local OpenAI-compatible servers (e.g. local
    Ollama) don't check auth at all, and the OpenAI client library requires
    *some* non-empty string regardless.

    cortex.classifier._resolve_api_key mirrors this shape for the same
    reason (its model config is independently swappable) but authorizes
    separately since it's a different builtin caller.
    """
    if is_ollama_cloud(base_url):
        return _get_api_key()
    try:
        resp = httpx.get(
            "http://kernel:8103/vault",
            params={"name": "MODEL_API_KEY", "builtin": "agent_core"},
            headers=kernel_client.admin_headers(),
            timeout=10,
        )
        if resp.status_code == 200:
            val = resp.json().get("value")
            if val:
                return val
    except Exception:
        pass
    return "unused"


# Model families that support reasoning/thinking. Capability metadata derived
# from Ollama's published model catalog (not a vendor preference). Models not
# matching any prefix simply ignore the thinking controls.
_THINKING_PREFIXES = (
    "deepseek-v4", "gpt-oss", "qwen3", "kimi-k", "glm-5",
    "nemotron-3", "minimax-m", "gemma4",
)


def _supports_thinking(model: str) -> bool:
    m = (model or "").lower()
    return any(m.startswith(p) for p in _THINKING_PREFIXES)


# Brief in-process cache of live model lists, keyed by base_url -- local and
# cloud endpoints have different catalogs, so one flat cache would leak one
# into the other.
_models_cache: dict[str, dict] = {}

# Known vision-supporting model prefixes. Used as a fast-path heuristic
# before falling back to /api/show's model_info. Sourced from Ollama Cloud's
# published model catalog — not exhaustive, but covers the common multimodal
# families. Models not matching any prefix are assumed text-only unless
# /api/show reports otherwise.
_VISION_PREFIXES = (
    "gpt-4o", "gpt-4-vision", "gpt-4.5",
    "claude-3.5", "claude-3", "claude-4",
    "gemini-2", "gemini-1.5",
    "llava", "qwen2-vl", "qwen2.5-vl", "qwen3-vl",
    "minicpm-v", "phi-3-vision", "phi-4-vision",
    "pixtral", "cogvlm", "internvl", "deepseek-vl",
    "idefics", "fuyu", "paligemma",
)


def _supports_vision(model: str) -> bool:
    """Return whether a model is known to support image inputs.

    Uses a fast prefix check against known vision model families, then
    falls back to /api/show's model_info for architecture-specific fields.
    Results are cached per-model alongside context_length.
    """
    m = (model or "").lower()
    if any(m.startswith(p) for p in _VISION_PREFIXES):
        return True
    # Fallback: check /api/show's model_info for vision-related fields.
    # Shares the cached fetch with get_model_context_length so the two
    # probes cost one network call per model, not two.
    mi = _fetch_model_info(model)
    for k in mi:
        kl = k.lower()
        if any(x in kl for x in ("vision", "visual", "multimodal", "image")):
            return True
    return False


def get_model_capabilities(model: str) -> dict:
    """Return a dict of known capabilities for a model.

    Returns:
        {"vision": bool, "context_length": int | None, "supports_thinking": bool}
    """
    return {
        "vision": _supports_vision(model),
        "context_length": get_model_context_length(model),
        "supports_thinking": _supports_thinking(model),
    }


def list_ollama_models(base_url: str = "https://ollama.com/v1") -> list[str]:
    """Return the live list of model ids from `base_url`'s /models endpoint --
    works against any Ollama-shaped server, local or cloud (both expose the
    same OpenAI-compatible /v1/models route, confirmed against a real local
    install). Cached per-base_url for 60s. Falls back to a small default set
    (cloud only) if the call fails and nothing's cached.
    """
    import time as _t
    cache = _models_cache.setdefault(base_url, {"ts": 0.0, "ids": []})
    if _t.time() - cache["ts"] < 60 and cache["ids"]:
        return cache["ids"]
    try:
        r = httpx.get(
            f"{base_url.rstrip('/')}/models",
            headers={"Authorization": f"Bearer {_resolve_model_api_key(base_url)}"},
            timeout=15.0,
        )
        if r.status_code == 200:
            ids = [m.get("id") for m in r.json().get("data", []) if m.get("id")]
            ids.sort()
            cache.update(ts=_t.time(), ids=ids)
            return ids
    except Exception:
        pass
    if cache["ids"]:
        return cache["ids"]
    return ["deepseek-v4-flash", "gpt-oss:120b", "qwen3.5:397b"] if is_ollama_cloud(base_url) else []


def warm_model_caches() -> None:
    """Pre-populate the model list + per-model capability caches.

    Blocking (issues one /api/show per model). Meant to run once in a
    background thread at startup so the first chat render doesn't pay the
    cold-cache cost — see main.lifespan. Best-effort: any failure just
    leaves the caches to warm lazily on first use.
    """
    try:
        from cortex.config import load as load_config
        base_url = (load_config() or {}).get("model", {}).get("base_url") or "https://ollama.com/v1"
        for m in list_ollama_models(base_url):
            get_model_capabilities(m)
    except Exception:
        pass


# Cache of model -> raw /api/show model_info, shared by every capability
# probe (context length + vision fallback). Both used to hit /api/show
# independently and uncached, so a single chat render fired ~2 HTTPS calls
# per model *every* time — each opening a fresh TLS connection. This caches
# the whole model_info blob (even the empty/failed result — negative caching)
# with a TTL, so at most one /api/show call per model per window. Ollama
# Cloud models frequently return an empty model_info, which is exactly why
# the old "cache only on success" path never warmed and re-fetched forever.
_MODEL_INFO_TTL = 600.0  # 10 min — capabilities are effectively static
_TURN_TIMEOUT = 600.0  # 10 min — a turn stuck longer than this (hung subprocess,
# dead socket that never errors) is treated as failed rather than left to hang
# forever with no error surfaced and nothing shown to the user.
_model_info_cache: dict = {}  # model -> {"ts": float, "info": dict}


def _fetch_model_info(model: str) -> dict:
    """Return Ollama Cloud's /api/show model_info for a model (cached).

    One network call per model per _MODEL_INFO_TTL window. Failures and
    empty responses are cached too, so an unhelpful model doesn't get
    re-probed on every page render. Returns {} when unknown.
    """
    import time as _t
    if not model:
        return {}
    hit = _model_info_cache.get(model)
    if hit and _t.time() - hit["ts"] < _MODEL_INFO_TTL:
        return hit["info"]
    info: dict = {}
    try:
        r = httpx.post(
            "https://ollama.com/api/show",
            headers={"Authorization": f"Bearer {_get_api_key()}"},
            json={"name": model},
            timeout=15.0,
        )
        if r.status_code == 200:
            info = r.json().get("model_info", {}) or {}
    except Exception:
        info = {}
    _model_info_cache[model] = {"ts": _t.time(), "info": info}
    return info


def get_model_context_length(model: str) -> int | None:
    """Return the model's context window (max input+output tokens), or None.

    Cached per-process (see _fetch_model_info). Uses Ollama Cloud's
    /api/show, which exposes architecture-specific <arch>.context_length.
    """
    if not model:
        return None
    mi = _fetch_model_info(model)
    cl = next((v for k, v in mi.items() if k.endswith(".context_length")), None)
    return int(cl) if cl else None


def output_token_tiers(context_length: int | None) -> list[int]:
    """Return output-token dropdown tiers capped by the model's context window.

    Starts from a fixed set of common tiers (4K-1M) and filters to those
    that fit within the model's total context window. Always includes the
    context window itself as the highest tier.

    Args:
        context_length: Model's total input+output token limit, or None.

    Returns:
        Sorted list of tier values, e.g. [4096, 8192, 16384, 32768, 65536].
    """
    base = [4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576]
    if context_length:
        base = [t for t in base if t <= context_length]
        if not base or base[-1] < context_length:
            base.append(context_length)
    return base


# Inference never routes through kernel's proxy, unconditionally -- not
# because cortex is broadly trusted, but because [model]/[classifier]
# base_url is a fixed, admin-configured endpoint, never an agent-chosen or
# attacker-influenced URL the way browser_open(url) is. Kernel's proxy
# exists to gate egress to destinations an agent (possibly steered by
# adversarial content) picks per-call -- inference was never that, so
# routing it through kernel bought mode-tier enforcement it never actually
# needed, at the cost of breaking any endpoint kernel's CONNECT-only proxy
# can't reach (confirmed: a local Ollama endpoint gets "400 Only CONNECT is
# supported" back).
#
# This is NOT "cortex is exempt from kernel's proxy in general" -- the
# isolated sandboxed browser (browser_open/click/etc., distinct from
# real_browser mode) still routes through kernel via browser/session.py's
# loopback relay, because unlike inference, the URLs it visits ARE
# agent-chosen and can be attacker-influenced. See FUTURE.md's "move the
# browser into sandbox" section: dropping cortex's HTTPS_PROXY/HTTP_PROXY
# entirely is only safe once that migration happens too -- doing it now
# would silently ungate the one cortex-resident tool that still needs it.
#
# One shared client for the whole process (not per-session): with no
# kernel routing, there's no session identity to stamp via X-Session-Id
# anymore, so there's nothing session-scoped left to cache or tear down.
_http_client: httpx.AsyncClient | None = None


def _get_inference_http_client() -> httpx.AsyncClient:
    global _http_client
    if _http_client is None:
        # trust_env=False: httpx defaults to honoring HTTP_PROXY/HTTPS_PROXY
        # from the environment even with no explicit proxy= given here, and
        # the container always has those set to kernel (docker-compose.yml).
        _http_client = httpx.AsyncClient(trust_env=False)
    return _http_client


def _build_model(model_override: str | None = None, session_id: str = "", user: str = "default") -> ChatOpenAI:
    """Build a ChatOpenAI model from the [model] config block.

    Honors config.model.{name, base_url, thinking, max_tokens} with an optional
    per-message override. Thinking effort is passed through Ollama Cloud's
    OpenAI-compatible endpoint via reasoning_effort + extra_body.thinking.type,
    but only for models that support reasoning (see _supports_thinking).

    Inference always uses the shared, unproxied client (_get_inference_http_client)
    regardless of base_url -- see that function's docstring for why routing
    inference through kernel was never actually buying mode-tier enforcement,
    unlike the isolated browser tools which still do route through kernel.
    """
    cfg = (load_config() or {}).get("model", {}) or {}
    model = model_override or cfg.get("name") or "deepseek-v4-flash"
    base_url = cfg.get("base_url") or "https://ollama.com/v1"
    # Per-session thinking overrides the global config; fall back to global.
    if session_id:
        from cortex.memory import get_session_thinking
        thinking = get_session_thinking(user, session_id) or cfg.get("thinking") or "high"
    else:
        thinking = (cfg.get("thinking") or "high").lower()
    max_tokens = int(cfg.get("max_tokens") or 0) or 65536

    extra_body: dict = {}
    if _supports_thinking(model):
        effort_map = {"off": "none", "low": "low", "medium": "medium", "high": "high", "max": "max"}
        extra_body["reasoning_effort"] = effort_map.get(thinking, "high")
        extra_body["thinking"] = {"type": "disabled" if thinking == "off" else "enabled"}

    return ChatOpenAI(
        model=model,
        openai_api_base=base_url,
        openai_api_key=_resolve_model_api_key(base_url),
        temperature=1.0,
        max_tokens=max_tokens,
        # Forwarded as the OpenAI client's extra_body (merged into the request
        # body at the top level). Kept inside extra_body so Ollama's "max"/"none"
        # values aren't rejected by client-side validation.
        extra_body=extra_body,
        http_async_client=_get_inference_http_client(),
    )


def _build_system_prompt(mode: str, specs: list[ToolSpec], skill_guidance: str = "") -> str:
    """Dynamically build the system prompt from ToolSpecs, mode, and stored
    facts. Modeled on pi's buildSystemPrompt (github.com/badlogic/pi-mono):
    a one-line identity, a tool list of one-liners, and guidelines — all
    derived from `specs`, nothing about the tool set hardcoded. Pi omits
    date/time entirely and relies on tools to ground "now"; Cortex is a
    personal assistant rather than a coding agent, so getting the date/time
    and "don't trust your training data" wrong is a direct user-facing
    failure (stale-year search queries, wrong "today"), not just noise —
    that's the one deliberate addition over pi's shape.
    """
    # Tool list: one-line summary from each spec.
    tool_lines = [f"- {s.name}: {s.summary}" for s in specs]
    tools_list = "\n".join(tool_lines) if tool_lines else "(none)"

    now = datetime.now(timezone.utc)
    date_str = now.strftime("%Y-%m-%d")
    time_str = now.strftime("%H:%M UTC")

    mode_line = {
        "basic": "You have read-only tools right now — no writes, no commands.",
        "ask": "You have read-only tools plus the ability to request write/command access or new domains — the user approves each request.",
        "dangerous": "You have full access — you can write files and run commands.",
    }.get(mode, "")

    facts = get_facts("user")
    def _fact_text(f):
        return f.get("fact") if isinstance(f, dict) else f
    facts_str = "\n".join(f"- {_fact_text(f)}" for f in facts) if facts else "(none yet)"

    # Guidelines: always-on + per-spec guidelines (exported by each tool).
    guidelines = [
        "Keep responses concise and helpful.",
        "Use Markdown formatting.",
        "If the user names a specific tool or method to use (e.g. \"via a browser\", \"using curl\"), "
        "use that one directly rather than substituting a different tool that finds similar "
        "information — only fall back to something else if the named tool actually fails.",
    ]
    if mode_line:
        guidelines.append(mode_line)
    seen = set(guidelines)
    for s in specs:
        if s.guideline and s.guideline not in seen:
            seen.add(s.guideline)
            guidelines.append(s.guideline)
    guidelines_block = "\n".join(f"- {g}" for g in guidelines)

    # Self-improvement workflow — only relevant once skill_propose is actually
    # available (cowork modes), and describes the *loop* rather than any one
    # tool, so it lives here rather than as a per-tool guideline line.
    skill_block = ""
    if any(s.name == "skill_propose" for s in specs):
        skill_block = """

Self-improvement (building new skills):
You ship with a small toolset on purpose. When a task needs a capability you don't have — sending
email, reading a calendar, calling some API — don't fake it or give up: write it as a skill.
1. Check skill_list first — you may have already built this, or a past attempt was rejected (read
   why before trying again).
2. Prefer a well-known API that needs no auth when one exists (e.g. Open-Meteo for weather, the HN
   Firebase API for news) over scraping or guessing at an interface.
3. If the skill needs a credential, ask for it with vault_request and wait for the user to confirm
   it's set — never ask them to paste a secret into chat, and never invent a workaround.
4. Write the skill and submit it with skill_propose. It is NOT usable until a human approves it on
   the /skills page — tell the user it's waiting for review, then wait.
5. Once approved, actually call the new tool (it will appear in your tool list on your next turn) —
   don't reimplement its logic inline.
6. For anything that should recur (e.g. "every day at 10am"), use schedule_create once every skill
   the task needs is approved and working."""

    skill_guidance_block = f"\n\nSkill guidance (procedures from your approved skills):\n{skill_guidance}" if skill_guidance else ""

    sections = [
        f"""You are a personal assistant running inside an app called Cortex. The current date is {date_str} and the time is {time_str}. Do not rely on your training data for current events, prices, versions, or anything else that changes over time — use your tools to check.""",
        f"Available tools:\n{tools_list}",
        f"Guidelines:\n{guidelines_block}{skill_block}{skill_guidance_block}",
        f"User facts:\n{facts_str}",
    ]
    return "\n\n".join(sections)


# ── Agent Loop ────────────────────────────────────────────────────────────────

async def _drain_astream_events(agent, current_text: str | list, config: dict,
                                 event_queue: asyncio.Queue, user: str,
                                 session_id: str, human_kwargs: dict | None = None) -> tuple[str, str]:
    """Run one ReAct turn through astream_events, streaming tool/response
    events to event_queue as they happen.

    Runs as its own asyncio.Task so the caller can race it against a stop
    signal and cancel it at any point — including mid-model-call, not just
    between tool calls. Must stay cancellable: don't add work here that
    swallows CancelledError or blocks without awaiting.

    Returns ("done", final_output) if the turn completed normally, or
    ("steer", steer_message) if a queued steer message interrupted it after
    the current tool finished — the caller should start a new turn with
    that text.
    """
    from cortex.web.components import tool_call as _tool_call, artifact_card as _artifact_card
    from cortex.agent.artifacts import get as _get_artifact
    from cortex.steering import get_steer

    tool_ts: dict[str, float] = {}
    tool_args: dict[str, object] = {}
    current_run_id = None
    final_output = ""

    async for event in agent.astream_events(
        {"messages": [HumanMessage(content=current_text, additional_kwargs=human_kwargs or {})]},
        config=config,
        version="v2",
    ):
        evt = event["event"]
        name = event.get("name", "")
        data = event.get("data", {})

        if evt == "on_tool_start":
            run_id = event.get("run_id") or name
            tool_input = data.get("input", "")
            args = tool_input if isinstance(tool_input, dict) else {"input": str(tool_input)}
            tool_ts[run_id] = time.monotonic()
            tool_args[run_id] = args
            append_session_event(user, session_id, {
                "role": "tool_start",
                "tool_name": name,
                "args": args,
                "ts": datetime.now(timezone.utc).isoformat(),
            })
            await event_queue.put(("tool_start", _tool_call(name, loading=True, uid=run_id)))
        elif evt == "on_tool_end":
            run_id = event.get("run_id") or name
            tool_output = data.get("output", "")
            # astream_events v2 hands on_tool_end a ToolMessage object, not a
            # plain string -- str(tool_output) is its repr
            # ("content='...' name='...' tool_call_id='...'"), which never
            # starts with "ARTIFACT:" even when the actual return value does.
            # Unwrap .content (what load_thread_messages reads from the same
            # ToolMessage via the checkpoint) so the live view and a reload
            # agree on what the tool actually returned -- without this, every
            # artifact (render_artifact, browser_screenshot) rendered as a
            # generic tool-call card showing the repr instead of the image.
            tool_content = getattr(tool_output, "content", tool_output)
            out_str = str(tool_content)[:500] if tool_content else "(no output)"
            started = tool_ts.pop(run_id, None)
            dur = (time.monotonic() - started) if started else None
            args = tool_args.pop(run_id, {})
            # Extract any embedded ARTIFACT: reference so the stored
            # tool result is a clean marker (not raw HTML with a comment).
            stored_result = out_str
            if "<!-- ARTIFACT:" in str(tool_content):
                m = re.search(r'<!-- ARTIFACT:([^ ]+)', str(tool_content))
                if m:
                    stored_result = f"ARTIFACT:{m.group(1)}"
            append_session_event(user, session_id, {
                "role": "tool",
                "tool_name": name,
                "result": stored_result,
                "ts": datetime.now(timezone.utc).isoformat(),
            })
            rendered_artifact = None
            if str(tool_content).startswith("ARTIFACT:"):
                artifact_id = str(tool_content).split(":", 1)[1].split(" ", 1)[0]
                artifact = _get_artifact(artifact_id)
                if artifact:
                    rendered_artifact = _artifact_card(
                        artifact["kind"], artifact["content"], artifact["title"], uid=run_id)
            await event_queue.put(("tool_end", rendered_artifact or _tool_call(
                name, status="done", args=args, result=out_str,
                duration=dur, uid=run_id)))

            # Check the steering queue immediately after a tool finishes, so
            # a queued steer can redirect before the next LLM call.
            steer_msg = get_steer(session_id)
            if steer_msg:
                return ("steer", steer_msg)
        elif evt == "on_chat_model_stream":
            chunk = data.get("chunk")
            run_id = event.get("run_id")
            if run_id != current_run_id:
                current_run_id = run_id
                final_output = ""
            if chunk and getattr(chunk, "content", "") and not getattr(chunk, "tool_calls", None):
                final_output += chunk.content
                await event_queue.put(("response_chunk", chunk.content))

    return ("done", final_output)


class AgentLoop:
    """The main agent loop using LangChain create_agent.

    Runs a continuous asyncio loop that processes incoming messages
    (from the chat UI, scheduler, or heartbeat) through a LangGraph
    agent. Each message streams tool calls and response chunks to the
    UI via SSE.
    """

    def __init__(self):
        self.running = False
        self._wake_event = asyncio.Event()
        self._pending_messages: list[dict] = []
        self._current_mode = "basic"

    def wake(self, message: dict | None = None) -> None:
        """Wake the agent loop to process a new message.

        If a message dict is provided, it's queued for processing on the
        next loop iteration. Used by the scheduler and heartbeat to
        trigger autonomous runs.
        """
        if message:
            self._pending_messages.append(message)
        self._wake_event.set()

    async def run(self) -> None:
        """Run the agent loop continuously.

        Polls for pending messages and wakes on new ones via wake().
        Runs until self.running is set to False (on shutdown).
        Used by the scheduler, heartbeat, and background tasks.
        """
        self.running = True
        config = load_config()
        interval = config.get("agent", {}).get("loop_interval_seconds", 5)

        while self.running:
            while self._pending_messages:
                msg = self._pending_messages.pop(0)
                try:
                    await self._process_message(msg)
                except Exception as e:
                    import traceback
                    print(f"[cortex] Agent error: {e}\n{traceback.format_exc()}", file=sys.stderr)
            try:
                await asyncio.wait_for(self._wake_event.wait(), timeout=interval)
                self._wake_event.clear()
            except asyncio.TimeoutError:
                pass

    async def _process_message(self, message: dict) -> dict[str, Any]:
        """Process a single message through the LangGraph agent.

        Builds the model, gathers tools (built-in + skills + MCP),
        constructs the system prompt, runs the agent with SSE streaming,
        and records results in the task ledger.

        Args:
            message: Dict with keys: user, text, mode, session_id,
                     stream_id, model (optional per-message override),
                     task_id (optional, for ledger tracking).

        Returns:
            Dict with "type" ("response" or "error") and "content".
        """
        user = message.get("user", "default")
        text = message.get("text", "")
        # "content" is what actually goes into the triggering HumanMessage --
        # a plain string normally, or a multimodal content-block list when
        # the message has attachments (see web/attachments.py). "text" stays
        # the plain string throughout for title generation and steering,
        # which both need real text, not content blocks, to work with.
        content = message.get("content") or text
        # Display metadata for load_thread_messages -- only meaningful for
        # this turn's own HumanMessage, not any later steered one (steering
        # doesn't carry attachment metadata through, see chat_send).
        human_kwargs = message.get("human_kwargs") or {}
        mode = message.get("mode", "basic")
        session_id = message.get("session_id", "")
        stream_id = message.get("stream_id", session_id)  # unique per-run SSE key

        # Ensure we have a valid session_id
        if not session_id:
            from cortex.memory import create_session
            session_id = create_session(user, "New Chat")

        self._current_mode = mode
        # Bind this task's context to the real session id and user so tools
        # that need them (browser_*, remember, session_search) don't have to
        # expose them as LLM-fillable args -- or worse, hardcode the wrong
        # constant (see set_current_user's docstring for why "default" was
        # a silent bug here).
        set_current_session(session_id)
        set_current_goal(content)
        set_current_user(user)

        # Mark task as running in the ledger (if this run was recorded)
        task_id = message.get("task_id", stream_id)
        from cortex.scheduler.ledger import update_task_status as _upd
        _upd(task_id, "running")

        # Gather tools: built-ins + agent-authored skills + MCP.
        # Skills are loaded fresh each turn (cheap — cached until an approval
        # invalidates it) so an approved skill is usable on the very next
        # turn, no restart required.
        from cortex.skills.registry import get_skill_specs, get_skill_tools, get_skill_guidance
        specs = get_builtin_specs(mode) + get_skill_specs(mode)
        builtin = get_builtin_tools(mode) + get_skill_tools(mode)
        skill_guidance = get_skill_guidance(mode)
        mcp_tools = await load_mcp_tools(mode)
        all_tools = builtin + mcp_tools

        # Model resolution: this turn's explicit override, else this session's
        # pinned model (set once via the chat picker, never the global
        # default), else _build_model's own fallback to config.toml.
        model_choice = message.get("model")
        if not model_choice:
            from cortex.memory import get_session_model
            model_choice = get_session_model(user, session_id)
        model = _build_model(model_choice, session_id=session_id, user=user)
        set_current_model(model_choice or "")
        instructions = _build_system_prompt(mode, specs, skill_guidance)

        agent = create_agent(
            model=model,
            tools=all_tools,
            system_prompt=instructions,
            checkpointer=get_checkpointer(),
        )

        # Run with streaming events to capture tool calls
        config = {"configurable": {"thread_id": session_id, "checkpoint_ns": ""}}

        # Get SSE event queue for live streaming (unique per run)
        event_queue = get_event_queue(stream_id)

        # Steering: run as a loop so a queued steer can inject a new turn
        # without returning. Each turn runs as a cancellable task, raced
        # against the stop signal so Stop can interrupt at any point —
        # mid-model-call or mid-tool — not just at a tool boundary.
        from cortex import runstate
        current_text = content
        final_output = ""
        stop_event = runstate.start_run(user, session_id, stream_id)
        try:
            first_turn = True
            while True:
                consume = asyncio.create_task(_drain_astream_events(
                    agent, current_text, config, event_queue, user, session_id,
                    human_kwargs if first_turn else None))
                first_turn = False
                stop_wait = asyncio.create_task(stop_event.wait())
                done, _pending = await asyncio.wait(
                    {consume, stop_wait}, return_when=asyncio.FIRST_COMPLETED,
                    timeout=_TURN_TIMEOUT)

                if not done:
                    # Neither the turn nor a stop request completed in time --
                    # something's hung (stuck subprocess, a dead socket that
                    # never raises). Cancel and fail loudly instead of
                    # leaving the run stuck forever with nothing surfaced.
                    consume.cancel()
                    stop_wait.cancel()
                    try:
                        await consume
                    except (asyncio.CancelledError, Exception):
                        pass
                    raise TimeoutError(f"Turn timed out after {_TURN_TIMEOUT:.0f}s")

                if stop_wait in done:
                    consume.cancel()
                    try:
                        await consume
                    except asyncio.CancelledError:
                        pass
                    raise asyncio.CancelledError("User stopped")
                stop_wait.cancel()

                kind, payload = consume.result()
                if kind == "steer":
                    # A queued steer interrupted this turn after its current
                    # tool finished — start a new turn with the steer text.
                    current_text = payload
                    set_current_goal(current_text)
                    continue

                final_output = payload
                if not final_output.strip():
                    # The model ended its turn with no text and no further
                    # tool call -- a genuine "gave up" completion, not a
                    # crash (we're on the normal success path). Previously
                    # this fell back to the last assistant text in the
                    # thread, which could be this SAME turn's own earlier
                    # "I will now call X" narration -- re-presenting a plan
                    # as if it were the answer. Say plainly that nothing
                    # came back, and persist it so a reload shows the same
                    # thing live did (an empty AIMessage renders as nothing
                    # on reload -- see load_thread_messages).
                    final_output = (
                        "The model ended this turn without a response or another tool "
                        "call -- it may not have followed through. Try resending or "
                        "rephrasing."
                    )
                    append_session_event(user, session_id, {
                        "role": "error",
                        "content": final_output,
                        "ts": datetime.now(timezone.utc).isoformat(),
                    })

                touch_session(user, session_id)

                # Auto-rename session if still default title, and push the new
                # title to the sidebar via SSE so it appears live without a
                # page reload. MUST happen before the "done" put below --
                # _stream_div_html's sse-close="done" tears down the client's
                # EventSource the instant "done" arrives, and chat_stream's
                # gen() also returns right after yielding it, so anything
                # queued after "done" is queued into a stream nobody is
                # reading from anymore (see git history: this used to run
                # after "done" and silently never reached the client).
                try:
                    from cortex.memory import list_sessions
                    sessions = list_sessions(user)
                    for s in sessions:
                        if s["id"] == session_id and s.get("title", "").startswith(("New Chat", "Session")):
                            title = await self._generate_title(text, user, mode, session_id)
                            if title:
                                rename_session(user, session_id, title)
                                await event_queue.put(("session_renamed", {"session_id": session_id, "title": title}))
                            break
                except Exception:
                    pass

                await event_queue.put(("done", {"text": final_output, "role": "assistant"}))
                _upd(task_id, "succeeded", summary=final_output[:200])
                break

        except (Exception, asyncio.CancelledError) as e:
            err_msg = f"Agent error: {e}"
            # A steer queued while this run was mid-tool never gets consumed
            # if the run dies before its next "did a tool just finish" check
            # (agent/__init__.py's get_steer call) -- it would otherwise sit
            # forever in steering.py's in-memory queue with nothing left to
            # drain it. Surface it as a persisted event instead of losing the
            # user's text silently (see chat.py's chat_send: it's shown
            # live in the response, but never written to the checkpoint).
            from cortex.steering import get_steer
            while (lost := get_steer(session_id)) is not None:
                lost_text = lost if isinstance(lost, str) else "(message with attachment)"
                append_session_event(user, session_id, {
                    "role": "error",
                    "content": f"Your message wasn't delivered -- the run failed first: \"{lost_text[:200]}\". Please resend it.",
                    "ts": datetime.now(timezone.utc).isoformat(),
                })
            append_session_event(user, session_id, {
                "role": "error",
                "content": err_msg,
                "ts": datetime.now(timezone.utc).isoformat(),
            })
            await event_queue.put(("done", {"text": err_msg, "role": "error"}))
            _upd(task_id, "failed", error=str(e))
            if isinstance(e, asyncio.CancelledError):
                raise
            return {"type": "error", "content": err_msg}
        finally:
            remove_event_queue(stream_id)
            runstate.end_run(user, session_id)

        return {"type": "response", "content": final_output}

    async def _generate_title(self, text: str, user: str, mode: str, session_id: str = "") -> str | None:
        """Generate a short 3-5 word session title from the first user message.

        Uses the LLM to summarize. Falls back to None (no rename) on
        any error so a title-generation failure never blocks the response.
        """
        try:
            model = _build_model(session_id=session_id, user=user)
            resp = await model.ainvoke([
                {"role": "system", "content": "Generate a concise 3-5 word title for this conversation. Reply with only the title, no quotes or punctuation."},
                {"role": "user", "content": text[:200]},
            ])
            # Collapse to a single line — the model doesn't always follow the
            # "3-5 words" instruction, and a multi-line title breaks the
            # single-line sidebar display.
            title = " ".join(resp.content.split()).strip('"').strip(".")[:50]
            return title or None
        except Exception:
            return None


# ── Module-level singleton ─────────────────────────────────────────────────────

_agent_loop: AgentLoop | None = None


def get_agent() -> AgentLoop:
    """Return the module-level AgentLoop singleton.

    Created lazily on first access. Used by web routes and the API
    to enqueue messages for processing.
    """
    global _agent_loop
    if _agent_loop is None:
        _agent_loop = AgentLoop()
    return _agent_loop