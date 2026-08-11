"""Chat send/stream/steer/stop routes — the hot path.

Split out of the old flat chat.py (Phase 2, see
claude-plans/vectorized-purring-turtle.md). Highest-risk file in the split:
touches AgentLoop, steering, and SSE event-queue plumbing directly.
"""

import asyncio
import uuid
from datetime import datetime, timezone

import httpx
from fastapi import APIRouter, Request, Depends, File, UploadFile
from fastapi.responses import HTMLResponse, StreamingResponse

from cortex.agent.state import get_event_queue
from cortex.agent.models import get_model_capabilities
from cortex.memory import clear_session_events, set_session_model, get_session_model
from cortex.mode import get_mode
from cortex import runstate
from cortex.config import load as load_config
from cortex.web.templates import h
from cortex.web.components import message, icon, attachment_chip
from cortex.web.routes.deps import require_user, get_agent
from cortex.web import attachments
from cortex import kernel_client

from .partials import _ensure_session, _sidebar_oob, _sidebar_bits, _stream_div_html


def make_router():
    r = APIRouter()

    @r.post("/chat/send")
    async def chat_send(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        text = form.get("text", "")
        # Set by the "Resume" button on a resumable error (see
        # runstate.reconcile_orphaned_runs / web/components/chat.py) --
        # continues the crashed run's LangGraph thread from its last
        # checkpoint instead of sending new text. No caption to type, so
        # this is exempt from the empty-send rejection below.
        continue_run = form.get("continue") == "1"
        session_id = request.cookies.get("session_id", "")

        # Pending attachments were uploaded (and possibly created this very
        # session, with its id already round-tripped via cookie) before this
        # send -- see chat_upload. An attachment-only send with no caption
        # is a normal thing to want ("look at this"), so only reject truly
        # empty sends.
        pending = attachments.list_pending(session_id) if session_id else []
        if not text.strip() and not pending and not continue_run:
            return ""

        session_id, created = _ensure_session(user, session_id)
        mode = get_mode(session_id)

        # Per-session model override
        model_override = (form.get("model") or "").strip()
        if model_override:
            set_session_model(user, session_id, model_override)

        # Same model-resolution order _build_model uses (override -> pinned
        # session model -> config default -> hardcoded fallback) -- needed
        # here too so an image attachment gets embedded only if the model
        # that's actually about to see it supports vision.
        effective_model = model_override or get_session_model(user, session_id)
        if not effective_model:
            effective_model = (load_config() or {}).get("model", {}).get("name") or "deepseek-v4-flash"
        vision = get_model_capabilities(effective_model).get("vision", False)

        stream_id = uuid.uuid4().hex[:12]

        # Sync mode to kernel so the egress proxy knows this session's tier.
        # The mode pill sets it via /chat/mode, but if that POST failed
        # (caught silently), kernel still sees "basic" and blocks non-allowlisted
        # domains. Syncing here on every message is the safety net.
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                await client.post("http://kernel:8103/set-mode",
                                  json={"sessionId": session_id, "mode": mode},
                                  headers=kernel_client.admin_headers())
        except Exception:
            pass

        # If the agent is already running for this session, queue the message
        # as a follow-up rather than starting a second concurrent run. The
        # agent loop checks its follow-up queue at run-end and processes any
        # waiting messages as a new turn. This prevents the human-agent-human-
        # agent anti-pattern where both parties block each other. Checked via
        # runstate (durable, keyed correctly by session_id) rather than the
        # old has_running_agent, which matched on stream_id by mistake and so
        # almost never actually caught a concurrent run.
        content = await attachments.build_message_content(text, pending, vision)
        if pending:
            attachments.pop_pending(session_id)
        attach_html = "".join(f'<div class="msg-attach-name">{h(a["filename"])}</div>' for a in pending)
        # For an attachment-only send (no caption), _generate_title needs
        # something other than an empty string to summarize -- the filenames
        # are the only signal available. Only affects title generation, not
        # what's shown in the sent message bubble (attach_html already
        # covers that from the original `text`).
        title_seed = text.strip() or (", ".join(a["filename"] for a in pending) if pending else text)
        # Reload must show the same thing the live send did (typed caption +
        # filename tags), not the raw content blocks the model sees (full
        # inlined file text, base64 image data) -- see load_thread_messages'
        # HumanMessage branch, which reads this back out of the stored
        # message's additional_kwargs instead of re-deriving it from content.
        human_kwargs = {"caption": text, "attachments": [a["filename"] for a in pending]} if pending else {}

        from cortex.steering import steer
        is_running = runstate.get_running_stream(user, session_id) is not None
        if is_running and continue_run:
            # Shouldn't normally happen -- Resume only appears on a session
            # runstate has already marked not-running -- but if it does
            # (e.g. two tabs), there's nothing to steer with (no new text),
            # so just no-op rather than queuing an empty nudge.
            return ""
        if is_running:
            steer(session_id, content)
            # Show the user's message so they see it was queued for steering
            user_msg_html = message(h(text) + attach_html, role="user",
                                    ts=datetime.now(timezone.utc).isoformat())
            # OOB into the persistent #queued-indicator container (declared
            # once in _chat_shell_html) rather than appending into
            # .messages-list -- an appended div has no id and nothing ever
            # removes it, so it used to sit in the transcript forever, even
            # after the queued message was long since delivered (see
            # streaming.py's steer_consumed event, which clears this same
            # container back to empty once the running turn actually
            # dequeues it).
            queued_oob = (f'<div id="queued-indicator" hx-swap-oob="outerHTML">'
                          f'<div class="thinking-indicator">{icon("arrow-repeat")} Queued — agent will respond shortly…</div>'
                          f'</div>')
            return HTMLResponse(user_msg_html + queued_oob)

        clear_session_events(user, session_id)

        # Claim the run synchronously, right here, with no `await` between
        # this and the is_running check above -- asyncio only switches
        # coroutines at an await point, so this pair is effectively atomic
        # against a second concurrent /chat/send for the same session (e.g.
        # a fast double-click on a Retry button). Without this, the actual
        # runstate.start_run() call happened later, deep inside
        # agent._process_message's background task, after model/tool setup
        # -- a window wide enough for two rapid clicks to both observe
        # is_running=False and both spawn a full concurrent run. loop.py
        # reuses this same claim via runstate.get_stop_event() instead of
        # claiming again.
        runstate.start_run(user, session_id, stream_id)

        # Start agent in background
        agent = get_agent()
        asyncio.create_task(agent._process_message({
            "user": user, "text": title_seed, "content": content, "human_kwargs": human_kwargs,
            "mode": mode, "session_id": session_id, "stream_id": stream_id,
            "continue": continue_run,
        }))

        # A continue has no new user text -- there's nothing to show a "YOU:"
        # bubble for, only the resumed run's own stream div (the old
        # resumable-error bubble that triggered this is already gone,
        # cleared above along with the rest of this session's events).
        user_msg_html = "" if continue_run else message(
            h(text) + attach_html, role="user", ts=datetime.now(timezone.utc).isoformat())
        # A brand-new session doesn't exist in the sidebar's already-rendered
        # HTML -- without this OOB swap it stays invisible (not even a "New
        # Chat" row) until the next full page load, same class of bug as
        # session_renamed below.
        sidebar_oob = _sidebar_oob(user, session_id) if created else ""
        resp = HTMLResponse(user_msg_html + _stream_div_html(stream_id) + sidebar_oob)
        resp.set_cookie(key="session_id", value=session_id)
        return resp

    @r.post("/chat/upload")
    async def chat_upload(request: Request, file: UploadFile = File(...),
                          user: str = Depends(require_user)):
        """Attach a file to the message about to be sent. Runs in every mode
        tier the same way -- see attachments.py's docstring for why this
        isn't gated behind workspace_write's dangerous-tier check."""
        session_id = request.cookies.get("session_id", "")
        session_id, created = _ensure_session(user, session_id)

        data = await file.read()
        kind = attachments.classify(file.filename or "upload")

        if kind == "image":
            effective_model = get_session_model(user, session_id)
            if not effective_model:
                effective_model = (load_config() or {}).get("model", {}).get("name") or "deepseek-v4-flash"
            vision = get_model_capabilities(effective_model).get("vision", False)
            if not vision:
                # Server-side defense in depth -- the composer JS disables
                # image attach for non-vision models, but paste/drop can
                # bypass a client-side-only check.
                resp = HTMLResponse(
                    f'<div class="attach-error">{icon("exclamation-triangle")} '
                    f'"{h(file.filename)}" can\'t be attached — the current model '
                    f'doesn\'t support images. Switch to a vision model first.</div>'
                )
                if created:
                    resp.set_cookie(key="session_id", value=session_id)
                return resp

        meta = attachments.save_upload(session_id, file.filename or "upload", data)
        chip = attachment_chip(meta["id"], meta["filename"], meta["kind"])
        sidebar_oob = _sidebar_oob(user, session_id) if created else ""
        resp = HTMLResponse(chip + sidebar_oob)
        if created:
            resp.set_cookie(key="session_id", value=session_id)
        return resp

    @r.post("/chat/upload/remove")
    async def chat_upload_remove(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        session_id = request.cookies.get("session_id", "")
        attachment_id = form.get("id", "")
        if session_id and attachment_id:
            attachments.remove_pending(session_id, attachment_id)
        return HTMLResponse("")

    @r.get("/chat/stream")
    async def chat_stream(stream_id: str, user: str = Depends(require_user)):
        """SSE endpoint — streams agent tool calls and response chunks in real-time."""
        queue = get_event_queue(stream_id)

        async def gen():
            # NOTE: deliberately no `finally: remove_event_queue(...)` here.
            # This generator ends on client disconnect too (e.g. navigating
            # away from the chat), and destroying the queue then would kill an
            # in-progress run's stream so returning to the page couldn't resume
            # it. The agent run owns the queue's lifetime and removes it when it
            # finishes -- see _process_message's finally.
            while True:
                event_type, payload = await queue.get()
                if event_type == "done":
                    # payload carries its own role -- "assistant" or "error"
                    # -- so a stopped/failed run renders the same red ERROR
                    # label live as it does after a reload (chat_page reads
                    # the same role from the persisted error event). Before
                    # this, every live "done" was hardcoded to role=assistant
                    # regardless of outcome, so a live error looked identical
                    # to a normal reply while a reload showed it correctly --
                    # exactly the kind of SSE-vs-normal-request inconsistency
                    # this refactor is about eliminating.
                    html = message(payload["text"], role=payload.get("role", "assistant"),
                                  ts=datetime.now(timezone.utc).isoformat())
                    # OOB-replace only #run-status-<stream_id> (thinking
                    # indicator + streamed text), not the whole SSE wrapper --
                    # see _stream_div_html's docstring for why that used to
                    # delete every tool card the run had rendered.
                    oob = f'<div id="run-status-{h(stream_id)}" hx-swap-oob="outerHTML">{html}</div>'
                    yield f"event: done\ndata: {oob.replace(chr(10), '')}\n\n"
                    break
                elif event_type == "tool_start":
                    yield f"event: tool_start\ndata: {payload.replace(chr(10), '')}\n\n"
                elif event_type == "tool_end":
                    yield f"event: tool_end\ndata: {payload.replace(chr(10), '')}\n\n"
                elif event_type == "session_renamed":
                    # payload: {"session_id": ..., "title": ...}. Rebuilds the
                    # sidebar row through the same _sidebar_bits/_session_item_html
                    # used everywhere else, so a live rename can't render
                    # differently than a reload does.
                    renamed_id = payload["session_id"]
                    title = payload["title"]
                    sidebar_items = _sidebar_bits(user, renamed_id)
                    oob = (f'<div class="sess-name" hx-swap-oob="innerHTML:.sess-name">{h(title)}</div>'
                           f'<div id="sidebar-sessions" hx-swap-oob="innerHTML">{sidebar_items}</div>')
                    yield f"event: session_renamed\ndata: {oob.replace(chr(10), '')}\n\n"
                elif event_type == "response_chunk":
                    yield f"event: response_chunk\ndata: {payload}\n\n"
                elif event_type == "steer_consumed":
                    # Clears the #queued-indicator container chat_send OOB-set
                    # when this steer was queued (see that branch's comment) --
                    # fires once the running turn actually dequeues the
                    # message, not just once it was sent.
                    oob = '<div id="queued-indicator" hx-swap-oob="outerHTML"></div>'
                    yield f"event: steer_consumed\ndata: {oob.replace(chr(10), '')}\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream")

    @r.post("/chat/steer")
    async def chat_steer(request: Request, user: str = Depends(require_user)):
        """Inject a mid-run steering message into the running agent's session.

        The message is queued and delivered after the current tool finishes,
        before the next LLM call — letting the user interrupt and redirect
        the agent without waiting for the current operation to complete.
        """
        form = await request.form()
        text = form.get("text", "")
        session_id = request.cookies.get("session_id", "")
        if not text.strip() or not session_id:
            return HTMLResponse("")
        from cortex.steering import steer
        steer(session_id, text.strip())
        return HTMLResponse("")

    @r.post("/chat/stop")
    async def chat_stop(request: Request, user: str = Depends(require_user)):
        """Force-stop the running agent for this session.

        Sets the stop signal runstate.start_run() handed out when the run
        began; the run loop races its work against that signal, so this
        interrupts immediately -- mid-model-call or mid-tool -- not just at
        the next tool boundary.
        """
        session_id = request.cookies.get("session_id", "")
        if not session_id:
            return HTMLResponse("")
        runstate.request_stop(session_id)
        return HTMLResponse("")

    return r


router = make_router()
