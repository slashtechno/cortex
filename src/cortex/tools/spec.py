"""ToolSpec registry — shared between built-in tools and skill tools.

This module intentionally imports nothing from agent/ or skills/ so it can be
imported freely by any part of the codebase without creating circular deps.

Tool axis is a single field, not a three-way tier:
    capability=None      -> safe to run without asking (available in every
                             mode, including basic). Covers pure reads AND
                             mutations whose effect is inert until something
                             else acts on it (remember, schedule_create,
                             skill_propose, vault_request) -- not "read-only"
                             in the literal sense.
    capability="<name>"  -> has an immediate real-world effect (shell exec,
                             file write, HTTP, browser). Unavailable in
                             basic. In ask mode, gated per-call through
                             interrupt() via the _gated wrapper (see cortex.tools.spec._build_tool) under this
                             capability, until the user approves it (once or
                             for the session). Runs ungated in dangerous
                             mode.

"Is this safe?" and "which approval bucket does it need?" used to be two
separate fields (safe: bool, capability: str | None) -- but they're the same
fact stated twice: a tool needs approval exactly when it has a bucket to put
that approval in. safe=True with a capability set was a representable but
meaningless state. One field makes that state unrepresentable: most unsafe
tools set capability to their own name (workspace_exec, http_request);
tools that should be approved together as one unit (the browser_* family)
share one explicitly (capability="browser").

The chat *mode* (basic/ask/dangerous, see cortex.mode) is the three-way
concept; the tool itself only ever has this one field.
"""

from __future__ import annotations

import contextvars
import inspect
from dataclasses import dataclass
from typing import Any, Callable, Awaitable

from langchain_core.tools import StructuredTool

# The chat session driving the current agent turn — set once per turn in
# _process_message, read by tools (browser_*) that need the real session id
# without exposing it as an LLM-fillable argument.
_current_session: contextvars.ContextVar[str] = contextvars.ContextVar(
    "cortex_current_session", default="default"
)
_current_model: contextvars.ContextVar[str] = contextvars.ContextVar(
    "cortex_current_model", default=""
)
# The user's message text driving the current turn -- set once per turn in
# _process_message, read by _risky() as context for the classifier (see
# cortex.classifier). Not the full conversation history, deliberately: see
# _risky()'s docstring for why more context isn't used here.
_current_goal: contextvars.ContextVar[str] = contextvars.ContextVar(
    "cortex_current_goal", default=""
)
# The authenticated user driving the current agent turn -- the real value is
# always the literal string "user" (get_user() in web/routes/deps.py; this
# app has no multi-user support), NOT "default". "default" is a distinct,
# separate bucket key used elsewhere for session_id/mode fallbacks when no
# turn is active. Tools that write user-scoped data (facts, sessions) must
# use this, not a hardcoded literal -- see _remember and session_search,
# which used to hardcode "default" and silently wrote to a bucket nothing
# ever read from.
_current_user: contextvars.ContextVar[str] = contextvars.ContextVar(
    "cortex_current_user", default="default"
)


def set_current_user(user: str):
    """Bind the current agent turn's authenticated user to this context.

    Set once per turn in _process_message; read by tools that write
    user-scoped data (remember, session_search) without needing it as an
    LLM-fillable argument.
    """
    return _current_user.set(user)


def get_current_user() -> str:
    """Return the user id driving the current agent turn.

    Falls back to "default" if no turn is active (e.g. during startup or
    testing) -- same fallback shape as get_current_session().
    """
    return _current_user.get()


def set_current_session(session_id: str):
    """Bind the current agent turn's session id to this context.

    Set once per turn in _process_message; read by tools (browser_*)
    that need the real session id without exposing it as an
    LLM-fillable argument.
    """
    return _current_session.set(session_id)


def get_current_session() -> str:
    """Return the session id driving the current agent turn.

    Falls back to "default" if no turn is active (e.g. during
    startup or testing).
    """
    return _current_session.get()


def set_current_model(model: str):
    """Bind the current agent turn's model id to this context.

    Set once per turn in _process_message; read by tools that need
    to know the model's capabilities (e.g. browser_screenshot).
    """
    return _current_model.set(model)


def get_current_model() -> str:
    """Return the model id driving the current agent turn.

    Falls back to "" if no turn is active.
    """
    return _current_model.get()


def set_current_goal(text: str):
    """Bind the current turn's user message. Set once per turn in
    _process_message; read by _risky() to give the classifier context
    for judging a pending action."""
    return _current_goal.set(text)


def get_current_goal() -> str:
    """Return the user message driving the current agent turn, or "" if
    no turn is active."""
    return _current_goal.get()


@dataclass(frozen=True)
class ToolSpec:
    """Self-describing tool manifest exported at the definition site."""

    fn: Callable[..., Awaitable[Any] | Any]
    name: str
    summary: str                         # one-line description for the system prompt
    description: str                     # full description shown to the model
    capability: str | None = None        # None = safe; a string = unsafe, gated
                                          # under this approval bucket. See module
                                          # docstring for why this is one field.
    guideline: str | None = None         # optional context-sensitive prompt guideline


def _allowed(capability: str | None, mode: str) -> bool:
    """A tool is available in a mode if it's safe (no capability), or the
    mode isn't basic. An unrecognized mode is treated as basic -- the most
    restrictive, never the most permissive -- so stale or corrupt state
    fails safe."""
    return capability is None or mode in ("ask", "dangerous")


def get_builtin_specs(specs: list[ToolSpec], mode: str) -> list[ToolSpec]:
    """Return the ToolSpecs available for the given mode."""
    return [s for s in specs if _allowed(s.capability, mode)]


def format_call(name: str, kwargs: dict) -> str:
    """Render a tool call as a short human-readable string for approval banners."""
    parts = ", ".join(f"{k}={v!r}" for k, v in kwargs.items())
    call = f"{name}({parts})"
    return call if len(call) <= 300 else call[:297] + "..."


def _needs_capability_check(capability: str) -> bool:
    """True if `capability` needs the human to approve this session's use of
    it at all -- basic mode never reaches an unsafe tool (see _allowed),
    dangerous mode is full trust with no per-call friction, and a capability
    already approved this session (cortex.approvals.approve) needs no
    further asking."""
    from cortex.mode import get_mode
    from cortex import approvals

    session_id = get_current_session()
    if get_mode(session_id) != "ask":
        return False
    return not approvals.is_approved(session_id, capability)


# Classifier verdicts are cached briefly per (session, capability, detail):
# langgraph's interrupt() re-executes a tool node's code from the top on
# every resume, up to the interrupt point (see cortex.agent.loop's "blocked"
# handling) -- without this, a call flagged once would re-invoke the LLM
# classifier on every resume of ANY sibling interrupt in the same turn, and
# a classifier that's marginal could flip its verdict between calls,
# nondeterministically skipping the interrupt it already raised once. This
# is a pure cache (not a decision store like the old once-grant) -- losing
# it on restart just means one extra classify() call, never a correctness
# issue.
_RISK_CACHE_TTL = 5 * 60
_risk_cache: dict[tuple[str, str, str], tuple[bool, str, float]] = {}


async def _risky(capability: str, detail: str) -> tuple[bool, str]:
    """(True, reason) if this specific call looks risky enough that a human
    should see it before it runs, else (False, "").

    Distinct from _needs_capability_check() and checked *in addition to* it,
    not instead: that answers "may this session use this capability at all"
    (session-scoped, ask-mode-only, capability-level trust). This answers
    "does this one specific call look risky" (call-scoped, runs in
    dangerous mode too, no session-long trust escape hatch -- every flagged
    call gets a fresh approval, on purpose, since accumulating trust here is
    exactly the habituation problem this exists to avoid).

    Two fixed rules, no config matrix (see cortex.real_browser and
    cortex.classifier's docstrings for why): the isolated sandboxed browser
    is never checked here (kernel's egress proxy already contains it --
    see ARCHITECTURE.md's trust boundary section -- so this would only add
    latency, not safety); the real/CDP-attached browser is always checked,
    in every mode, because CDP-attach bypasses kernel's proxy entirely and
    has no other structural containment (a deliberate, informed choice --
    not an oversight). Every other unsafe capability is checked only in
    dangerous mode, where _needs_capability_check() itself is always False.
    """
    import time
    from cortex.mode import get_mode
    from cortex import real_browser, classifier

    session_id = get_current_session()
    if capability == "browser":
        if not real_browser.is_real(session_id):
            return False, ""
    elif get_mode(session_id) != "dangerous":
        return False, ""

    key = (session_id, capability, detail)
    cached = _risk_cache.get(key)
    now = time.time()
    if cached is not None and now - cached[2] < _RISK_CACHE_TTL:
        return cached[0], cached[1]

    flagged, reason = await classifier.classify(get_current_goal(), detail)
    _risk_cache[key] = (flagged, reason, now)
    return flagged, reason


async def _call_fn(spec: ToolSpec, is_async: bool, kwargs: dict) -> Any:
    """Invoke spec.fn, converting a bare SystemExit into a normal exception.

    Some third-party libraries call sys.exit() when a helper meant to be a
    CLI entry point gets used as a plain library call instead (e.g. spacy's
    downloader does this on a failed subprocess) -- SystemExit is a
    BaseException, so left alone it skips every `except Exception` in
    langgraph/langchain's tool-call chain and unwinds straight through the
    ASGI stack, killing the whole cortex process (every session, not just
    the one that triggered it) instead of surfacing as one failed tool
    call. This is the single point every tool -- builtin or skill -- is
    actually invoked through (see module docstring), so guarding here
    covers both uniformly instead of relying on each call site to do it.
    """
    try:
        result = spec.fn(**kwargs)
        if is_async:
            result = await result
        return result
    except SystemExit as e:
        raise RuntimeError(f"tool '{spec.name}' exited via sys.exit({e.code})") from e


def _build_tool(spec: ToolSpec) -> StructuredTool:
    """Wrap a ToolSpec's fn into a LangChain StructuredTool.

    Unsafe tools get their `.coroutine` swapped for a gated wrapper that
    pauses the graph via langgraph's interrupt() before ever calling the
    real fn -- built once here so individual tool functions don't need to
    remember to call it. See cortex.agent.loop's "blocked" handling for how
    a paused interrupt surfaces to the UI, and cortex.approvals' module
    docstring for why approval state itself no longer lives here.
    """
    is_async = inspect.iscoroutinefunction(spec.fn)

    async def _run(**kwargs):
        return await _call_fn(spec, is_async, kwargs)

    tool = StructuredTool.from_function(spec.fn, name=spec.name,
                                       description=spec.description, coroutine=_run)

    if spec.capability is not None:
        capability = spec.capability

        async def _gated(**kwargs):
            from langgraph.types import interrupt

            detail = format_call(spec.name, kwargs)
            needs_capability = _needs_capability_check(capability)
            risky, reason = (False, "") if needs_capability else await _risky(capability, detail)
            if needs_capability or risky:
                payload = {
                    "capability": f"risk:{capability}" if risky and not needs_capability else capability,
                    "detail": detail,
                    "note": f"Flagged as risky: {reason}" if risky and not needs_capability else "",
                }
                decision = interrupt(payload)
                if decision != "approved":
                    return (f"Access to '{capability}' was denied for this call. Do not retry it "
                            "-- try another approach or ask the user.")
            return await _call_fn(spec, is_async, kwargs)

        tool.coroutine = _gated

    return tool


def get_builtin_tools(specs: list[ToolSpec], mode: str) -> list[StructuredTool]:
    """Return LangChain tools available for the given mode."""
    return [_build_tool(s) for s in get_builtin_specs(specs, mode)]


def tool_manifest(specs: list[ToolSpec], mode: str = "basic") -> list[dict]:
    """Serializable manifest (name, summary, description, safe) for UI/API.

    Exposes "safe" (a bool) rather than the raw capability string -- UI/API
    consumers only ever need "does this need approval", not which bucket.
    """
    return [
        {
            "name": s.name,
            "summary": s.summary,
            "description": s.description,
            "safe": s.capability is None,
            "modes": [m for m in ("basic", "ask", "dangerous") if _allowed(s.capability, m)],
        }
        for s in specs
    ]
