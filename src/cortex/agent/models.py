"""Model resolution, capability probing, and the shared inference HTTP client.

Split out of the old flat agent/__init__.py (Phase 3 of the maintainability
refactor, see claude-plans/vectorized-purring-turtle.md). Owns three
in-process caches (_models_cache, _model_info_cache, the singleton HTTP
client) alongside the functions that use them.
"""

import time as _t

import httpx
from langchain_openai import ChatOpenAI

from cortex import kernel_client
from cortex.config import load as load_config


def _get_llm_api_key() -> str:
    """Fetch LLM_API_KEY from the vault API at call time, authorized as the
    agent-core built-in caller (see BUILTIN_SECRET_ALLOWLIST in
    kernel_service/app.py). No env-var fallback -- see cortex.vault's
    docstring for why that was removed.

    One credential for whatever [model] endpoint is configured -- Ollama
    Cloud, a local Ollama, or any other OpenAI-compatible provider (see
    config.toml's [model] block). Used both for inference calls
    (_resolve_model_api_key) and, guarded by is_ollama_cloud, for the
    Ollama-Cloud-specific capability probe in _fetch_model_info below --
    that guard matters: without it, a key meant for some other provider
    would get sent as a Bearer token to ollama.com whenever the configured
    endpoint isn't Ollama Cloud, which is a cross-provider credential leak,
    not just a wrong-looking auth failure.
    """
    try:
        resp = httpx.get(
            "http://kernel:8103/vault",
            params={"name": "LLM_API_KEY", "builtin": "agent_core"},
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
    "notollama.com.example.com". Used to gate whether LLM_API_KEY is safe
    to send to ollama.com's capability-probe endpoint (see
    _get_llm_api_key), and by cortex.web.routes.settings for the UI's
    "Ollama Cloud" vs "custom endpoint" hint text."""
    from urllib.parse import urlparse
    host = (urlparse(base_url).hostname or "").lower().rstrip(".")
    return host == "ollama.com" or host.endswith(".ollama.com")


def _resolve_model_api_key(base_url: str) -> str:
    """API key for the configured [model] provider -- one vault secret
    (LLM_API_KEY) regardless of which OpenAI-compatible endpoint that is.

    Falls back to a harmless placeholder if unset -- most self-hosted/local
    servers (e.g. local Ollama) don't check auth at all, and the OpenAI
    client library requires *some* non-empty string regardless.

    cortex.classifier._resolve_api_key delegates here directly (not a
    parallel implementation) so the classifier and the main agent can't
    drift on how they resolve a provider's API key.
    """
    key = _get_llm_api_key()
    return key or "unused"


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
_model_info_cache: dict = {}  # model -> {"ts": float, "info": dict}


def _fetch_model_info(model: str) -> dict:
    """Return Ollama Cloud's /api/show model_info for a model (cached).

    One network call per model per _MODEL_INFO_TTL window. Failures and
    empty responses are cached too, so an unhelpful model doesn't get
    re-probed on every page render. Returns {} when unknown.

    Only attaches LLM_API_KEY as a Bearer token when the *configured*
    [model] endpoint is actually Ollama Cloud -- since that one vault
    secret now covers whatever provider is configured, sending it
    unconditionally to ollama.com would leak a different provider's
    credential to Ollama's servers whenever [model] points elsewhere.
    Called with no auth in that case; ollama.com's public catalog entries
    don't require it.
    """
    if not model:
        return {}
    hit = _model_info_cache.get(model)
    if hit and _t.time() - hit["ts"] < _MODEL_INFO_TTL:
        return hit["info"]
    info: dict = {}
    try:
        configured_base_url = (load_config() or {}).get("model", {}).get("base_url") or "https://ollama.com/v1"
        headers = {}
        if is_ollama_cloud(configured_base_url):
            key = _get_llm_api_key()
            # An empty key must NOT become "Bearer " (trailing space, no
            # token) -- that's an illegal header value that raises
            # httpx.LocalProtocolError, which then looked identical to a
            # real network failure (caught below, negative-cached for
            # _MODEL_INFO_TTL) instead of just... not authenticating.
            if key:
                headers = {"Authorization": f"Bearer {key}"}
        r = httpx.post(
            "https://ollama.com/api/show",
            headers=headers,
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
