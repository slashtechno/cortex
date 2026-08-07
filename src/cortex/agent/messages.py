"""UI helpers — convert LangChain checkpoint messages to UI dicts.

LangGraph stores conversation history as typed LangChain message objects
(HumanMessage, AIMessage, ToolMessage) inside checkpoints. This module
converts those into plain dicts the web UI can render, with timestamps
mapped from checkpoint metadata.
"""

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from cortex.agent.checkpointer import JsonCheckpointer


def _display_text(m: HumanMessage) -> str:
    """What a HumanMessage should show as, on reload -- must match what the
    live send showed, not the raw model-facing content. An attachment-
    bearing message's content is a list of blocks that includes the full
    inlined file text or base64 image data (see web/attachments.py); none
    of that belongs in the chat bubble, so chat_send stashes the original
    typed caption in additional_kwargs["caption"] for exactly this reader.
    Falls back to joining any text-type blocks for list-content messages
    without that metadata (e.g. a steered follow-up), so a raw Python repr
    never reaches the page either way.
    """
    kw = getattr(m, "additional_kwargs", {}) or {}
    if "caption" in kw:
        return kw["caption"]
    return _full_text(m)


def _full_text(m: HumanMessage) -> str:
    """The full text content of a HumanMessage -- caption plus any inlined
    file text, unlike _display_text which shows only the caption for an
    attachment-bearing message. Used for search (session_search needs to
    find text inside an uploaded file, not just the caption the user typed
    around it), never for display."""
    content = m.content
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    return str(content)


def load_thread_messages(thread_id: str) -> list[dict]:
    """Load all messages for a thread from the latest checkpoint.

    Converts LangChain message objects into UI dicts:
      HumanMessage -> {"role": "user", "content": ...}
      AIMessage      -> {"role": "assistant", "content": ...}
                     (plus one {"role": "tool_start", ...} per tool_call)
      ToolMessage    -> {"role": "tool", "tool_name": ..., "result": ...}

    A best-effort `ts` (ISO timestamp) is attached by walking the checkpoint
    history: each checkpoint records the messages it contained plus a
    created_at, so each message is mapped to the step-time it first appeared.
    """
    cp = JsonCheckpointer()
    config = {"configurable": {"thread_id": thread_id, "checkpoint_ns": ""}}
    tup = cp.get_tuple(config)
    if tup is None:
        return []
    messages = tup.checkpoint.get("channel_values", {}).get("messages", []) or []

    # Map each message index to the created_at of the checkpoint where it first
    # appeared (checkpoints are cumulative, ordered by step ascending).
    ts_map: dict[int, str] = {}
    try:
        tuples = list(cp.list(config))
        tuples.sort(key=lambda t: (t.metadata or {}).get("step", 0))
        prev = 0
        for t in tuples:
            n = len(t.checkpoint.get("channel_values", {}).get("messages", []) or [])
            ca = (t.metadata or {}).get("created_at")
            if ca:
                for idx in range(prev, n):
                    ts_map.setdefault(idx, ca)
            prev = n
    except Exception:
        pass

    # Map each ToolMessage result to its tool_call_id so we can render ONE terse
    # block per tool call (args + result) instead of two separate cards.
    tool_results: dict[str, str] = {}
    tool_result_ts: dict[str, str] = {}
    for idx, m in enumerate(messages):
        if isinstance(m, ToolMessage):
            tcid = getattr(m, "tool_call_id", None)
            if tcid:
                tool_results[tcid] = m.content
                rts = ts_map.get(idx)
                if rts:
                    tool_result_ts[tcid] = rts

    def _duration(call_ts, res_ts):
        try:
            from datetime import datetime
            if not call_ts or not res_ts:
                return None
            a = datetime.fromisoformat(call_ts.replace("Z", "+00:00"))
            b = datetime.fromisoformat(res_ts.replace("Z", "+00:00"))
            d = (b - a).total_seconds()
            return d if d >= 0 else None
        except Exception:
            return None

    out: list[dict] = []
    for j, m in enumerate(messages):
        ts = ts_map.get(j)
        if isinstance(m, HumanMessage):
            out.append({"role": "user", "content": _display_text(m), "search_text": _full_text(m), "ts": ts,
                        "attachments": (getattr(m, "additional_kwargs", {}) or {}).get("attachments", [])})
        elif isinstance(m, AIMessage):
            # A model that narrates before calling a tool ("I'll now use
            # browser_open" + the call) puts both in this same AIMessage --
            # content first, tool_calls second, matching how it generated
            # them. Render in that order, not calls-then-text, or the card
            # appears to have run before the sentence describing it.
            if m.content:
                out.append({"role": "assistant", "content": m.content, "ts": ts})
            for tc in getattr(m, "tool_calls", []) or []:
                tcid = tc.get("id")
                out.append({
                    "role": "tool",
                    "tool_name": tc.get("name", "tool"),
                    "args": tc.get("args", {}),
                    "result": tool_results.get(tcid, "") if tcid else "",
                    "ts": ts,
                    "duration": _duration(ts, tool_result_ts.get(tcid) if tcid else None),
                })
        # ToolMessages are folded into the tool_start entry above; skip them here.
    return out


def count_thread_messages(thread_id: str) -> int:
    """Count user+assistant turns in a thread (for the session index).

    Excludes tool messages so the count reflects actual conversation turns.
    """
    msgs = load_thread_messages(thread_id)
    return sum(1 for m in msgs if m["role"] in ("user", "assistant"))


def thread_exists(thread_id: str) -> bool:
    """Check if a thread has any checkpoints on disk.

    Returns False for threads that were never started or have been deleted.
    """
    cp = JsonCheckpointer()
    config = {"configurable": {"thread_id": thread_id, "checkpoint_ns": ""}}
    return cp.get_tuple(config) is not None