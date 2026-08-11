"""One ReAct turn through astream_events, streaming tool/response events live.

Split out of the old flat agent/__init__.py (Phase 3 of the maintainability
refactor, see claude-plans/vectorized-purring-turtle.md).
"""

import asyncio
import re
import time
from datetime import datetime, timezone
from typing import Any

from langchain_core.messages import HumanMessage
from langgraph.types import Command

from cortex.memory import append_session_event


async def _drain_astream_events(agent, current_text: str | list, config: dict,
                                 event_queue: asyncio.Queue, user: str,
                                 session_id: str, human_kwargs: dict | None = None,
                                 resume: dict | None = None,
                                 continue_run: bool = False) -> tuple[str, Any]:
    """Run one ReAct turn through astream_events, streaming tool/response
    events to event_queue as they happen.

    Runs as its own asyncio.Task so the caller can race it against a stop
    signal and cancel it at any point — including mid-model-call, not just
    between tool calls. Must stay cancellable: don't add work here that
    swallows CancelledError or blocks without awaiting.

    `resume`, when given, replaces the normal new-HumanMessage input with
    Command(resume=resume) -- continuing a turn paused on a gated tool's
    interrupt() call (see cortex.tools.spec._build_tool) rather than
    starting a new one. `current_text`/`human_kwargs` are ignored in that
    case.

    `continue_run`, when true (and `resume` is None), passes `None` as the
    graph input instead of a new HumanMessage or a Command(resume=...) --
    LangGraph's convention for "continue this thread from its last
    checkpoint, no new input." Used to resume a run whose process died
    mid-turn (see runstate.reconcile_orphaned_runs / web/routes/chat/send.py's
    `continue` form field), as distinct from a gated-tool interrupt (which
    needs an actual decision value, not a bare continue) or the "model gave
    up" empty-completion case (which has no pending graph work at all --
    see the post-loop ainvoke(None) comment below for why a bare continue
    against a *terminal* checkpoint is already proven safe: it's exactly
    what that probe does after every ordinary turn). Because durability
    defaults to "async" here (checkpoints commit while the *next* step
    runs, not before), whatever step was genuinely in flight when the
    process died did not finish checkpointing -- continuing re-executes
    that step from its start rather than resuming mid-step. For a tool
    call, that means at-least-once execution, not exactly-once; callers
    that surface this to a human (the "Resume" button) say so plainly.

    Returns ("done", final_output) if the turn completed normally,
    ("steer", steer_message) if a queued steer message interrupted it after
    the current tool finished — the caller should start a new turn with
    that text — or ("blocked", interrupts) if the graph paused again on one
    or more new interrupt() calls, where `interrupts` is the list of
    langgraph Interrupt objects still pending.
    """
    from cortex.web.components import tool_call as _tool_call, artifact_card as _artifact_card
    from cortex.agent.artifacts import get as _get_artifact
    from cortex.steering import get_steer

    tool_ts: dict[str, float] = {}
    tool_args: dict[str, object] = {}
    tool_names: dict[str, str] = {}
    current_run_id = None
    final_output = ""

    graph_input = (
        Command(resume=resume) if resume is not None
        else None if continue_run
        else {"messages": [HumanMessage(content=current_text, additional_kwargs=human_kwargs or {})]}
    )

    async for event in agent.astream_events(
        graph_input,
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
            tool_names[run_id] = name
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
            tool_names.pop(run_id, None)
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
                # Tell the UI its "Queued — agent will respond shortly…"
                # indicator is stale now -- see chat/send.py's steer_consumed
                # handler, which OOB-clears #queued-indicator on this event.
                await event_queue.put(("steer_consumed", ""))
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

    # astream_events has no dedicated event for "the graph paused on
    # interrupt()" -- it just stops yielding for this step. Query it via a
    # no-op ainvoke(None, ...) rather than aget_state(): when a parallel
    # step has two gated tool calls and only one gets resumed, LangGraph
    # replays BOTH tasks this invocation (see cortex.tools.spec's
    # _build_tool), but the *resolved* one's task.interrupts entry (what
    # aget_state().tasks exposes) stays stale -- still showing its original,
    # already-consumed Interrupt -- until the whole parallel step formally
    # advances, which it can't until every sibling resolves too. Reading
    # that stale field re-recorded an already-approved call as pending
    # again (confirmed live: it re-executed correctly but reappeared in the
    # banner). ainvoke(None, config) doesn't replay anything -- it's a pure
    # read of the graph's current, accurate `__interrupt__` output, exactly
    # what a fresh ainvoke() call would report right now.
    result = await agent.ainvoke(None, config=config)
    if result.get("__interrupt__"):
        interrupts = result["__interrupt__"]
        if interrupts:
            # Any run_id still in tool_ts started (on_tool_start fired) but
            # never finished (on_tool_end never fired -- interrupt() paused
            # the call mid-execution, it never returned). Left alone, that
            # loading card sits on "running…" forever in the live view even
            # though the run has genuinely stopped -- a reload looks fine
            # regardless (load_thread_messages rebuilds from the persisted
            # checkpoint, which only ever has the one eventual ToolMessage),
            # but this is exactly the live-vs-reload mismatch this app
            # otherwise guards against. OOB-close it out here instead.
            for run_id, name in list(tool_names.items()):
                args = tool_args.pop(run_id, {})
                tool_ts.pop(run_id, None)
                tool_names.pop(run_id, None)
                await event_queue.put(("tool_end", _tool_call(
                    name, args=args,
                    result="Waiting for your approval — see the banner above.",
                    uid=run_id)))
            return ("blocked", interrupts)

    return ("done", final_output)
