"""One ReAct turn through astream_events, streaming tool/response events live.

Split out of the old flat agent/__init__.py (Phase 3 of the maintainability
refactor, see claude-plans/vectorized-purring-turtle.md).
"""

import asyncio
import re
import time
from datetime import datetime, timezone

from langchain_core.messages import HumanMessage

from cortex.memory import append_session_event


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
