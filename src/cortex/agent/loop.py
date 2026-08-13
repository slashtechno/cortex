"""The main agent loop using LangChain create_agent.

Split out of the old flat agent/__init__.py (Phase 3 of the maintainability
refactor, see claude-plans/vectorized-purring-turtle.md). Highest-risk file
in the split: mixes tool orchestration, model/prompt setup, SSE/streaming
control flow, and three separate persistence paths in _process_message.
Several branches below are deliberate fixes for past live bugs (see the
inline comments) -- preserve them verbatim, don't "clean up" during a
future edit without re-reading why they're there.
"""

from __future__ import annotations

import asyncio
import sys
from datetime import datetime, timezone
from typing import Any

from langchain.agents import create_agent

from cortex.config import load as load_config
from cortex.memory import append_session_event, rename_session, touch_session
from cortex.tools.spec import set_current_session, set_current_model, set_current_user, set_current_goal
from cortex.agent.tools import get_builtin_specs, get_builtin_tools
from cortex.agent.mcp import load_mcp_tools
from cortex.agent.models import _build_model
from cortex.agent.prompt import _build_system_prompt
from cortex.agent.state import get_checkpointer, get_event_queue, remove_event_queue
from cortex.agent.streaming import _drain_astream_events
# Imported lazily inside _process_message, not at module level: cortex.skills.registry
# itself imports from cortex.agent.tools, so importing it here at module scope while
# this module is still initializing creates a circular import.

_TURN_TIMEOUT = 600.0  # 10 min — a turn stuck longer than this (hung subprocess,
# dead socket that never errors) is treated as failed rather than left to hang
# forever with no error surfaced and nothing shown to the user.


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
                     task_id (optional, for ledger tracking), resume
                     (optional -- {interrupt_id: "approved"|"denied"},
                     continues a turn paused on a gated tool's interrupt()
                     instead of starting a new one from `text`; see
                     web/routes/chat/approvals.py), continue (optional --
                     bool, resumes a run whose process died mid-turn from
                     its last LangGraph checkpoint with no new input,
                     instead of starting a new turn from `text`; see
                     web/routes/chat/send.py's `continue` form field and
                     _drain_astream_events' docstring for the at-least-once
                     re-execution caveat this implies).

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
        instructions = _build_system_prompt(mode, specs, skill_guidance, user)

        agent = create_agent(
            model=model,
            tools=all_tools,
            system_prompt=instructions,
            checkpointer=get_checkpointer(),
        )

        # Run with streaming events to capture tool calls
        config = {
            "configurable": {"thread_id": session_id, "checkpoint_ns": ""},
            "recursion_limit": 100,
        }

        # Get SSE event queue for live streaming (unique per run)
        event_queue = get_event_queue(stream_id)

        # Steering: run as a loop so a queued steer can inject a new turn
        # without returning. Each turn runs as a cancellable task, raced
        # against the stop signal so Stop can interrupt at any point —
        # mid-model-call or mid-tool — not just at a tool boundary.
        from cortex import runstate
        current_text = content
        final_output = ""
        resume = message.get("resume")
        continue_run = message.get("continue", False)
        # chat_send pre-claims the run synchronously (check-then-claim with
        # no await between, closing the double-submit race -- see its
        # comment) before scheduling this coroutine; reuse that same stop
        # Event rather than calling start_run() again, which would replace
        # it and silently drop a request_stop() that raced in between. Other
        # callers of _process_message (background_task, scheduled runs)
        # haven't pre-claimed, so fall back to claiming here as before.
        stop_event = runstate.get_stop_event(session_id) or runstate.start_run(
            user, session_id, stream_id)
        try:
            first_turn = True
            while True:
                consume = asyncio.create_task(_drain_astream_events(
                    agent, current_text, config, event_queue, user, session_id,
                    human_kwargs if first_turn else None,
                    resume=resume if first_turn else None,
                    continue_run=continue_run if first_turn else False))
                first_turn = False
                resume = None
                continue_run = False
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

                if kind == "blocked":
                    # One or more gated tool calls paused the graph on
                    # interrupt() (see cortex.tools.spec._build_tool) --
                    # record each as a pending display entry, keyed by the
                    # interrupt's own id so the approve/deny routes can
                    # resume it directly (see cortex.approvals' module
                    # docstring). The turn ends here, same as it always has
                    # when waiting on a human decision -- runstate.end_run()
                    # still fires in the finally below, so the session reads
                    # as idle, not running, while the banner is up.
                    from cortex import approvals
                    caps = []
                    for i in payload:
                        approvals.request(session_id, i.id, i.value.get("capability", ""),
                                          i.value.get("detail", ""), i.value.get("note", ""))
                        caps.append(i.value.get("capability", "").removeprefix("risk:"))
                    final_output = (
                        f"Waiting for the user to approve {', '.join(caps)} access "
                        "(see the banner in their chat UI)."
                    )
                    touch_session(user, session_id)
                    await event_queue.put(("done", {"text": final_output, "role": "assistant"}))
                    _upd(task_id, "succeeded", summary=final_output[:200])
                    break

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
                                # Auto-generated titles collide often (e.g. several
                                # "Greeting and X" / "Hetzner Auction ..." sessions
                                # in practice) with no disambiguator but a relative
                                # timestamp -- confirmed live to cause real
                                # mis-navigation (BUGS.md #6). Append " (2)", " (3)",
                                # etc. against this user's OTHER existing titles so
                                # each stays unique without changing the model's
                                # own title-generation behavior.
                                existing_titles = {s.get("title", "") for s in sessions if s["id"] != session_id}
                                if title in existing_titles:
                                    n = 2
                                    while f"{title} ({n})" in existing_titles:
                                        n += 1
                                    title = f"{title} ({n})"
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
            # (agent/streaming.py's get_steer call) -- it would otherwise sit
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
