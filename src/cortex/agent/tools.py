"""Built-in tools, self-describing via a ToolSpec registry.

Each tool exports its own metadata (name, one-line summary, full description,
permission tier, optional system-prompt guideline) at the point of definition.
Tool discovery (mode gating) and the system-prompt builder read these exported
properties — no tool-specific knowledge is hardcoded anywhere else, mirroring
pi's buildSystemPrompt approach.

Permission tiers (which modes a tool is available in):
    chat   -> all modes (chat, cowork-ask, cowork-full)
    cowork -> cowork-ask + cowork-full
    full   -> cowork-full only

Secrets are fetched from the vault API at call time (never from container env).
"""

from __future__ import annotations

import inspect
import os
from dataclasses import dataclass
from typing import Any, Callable, Awaitable

import httpx
from langchain_core.tools import StructuredTool

from cortex.tools.builtin.calculator import _safe_eval
from cortex.tools.builtin.web_search import run as _web_search_run
from cortex.tools.builtin.web_fetch import run as _web_fetch_run
from cortex.tools.builtin.workspace import run as _workspace_run

VAULT_API = os.environ.get("VAULT_API_URL", "http://egress-proxy:8103")


async def _get_secret(name: str) -> str | None:
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{VAULT_API}/vault", params={"name": name})
            if resp.status_code == 200:
                return resp.json().get("value")
    except Exception:
        pass
    return os.environ.get(name)


@dataclass(frozen=True)
class ToolSpec:
    """Self-describing tool manifest exported at the definition site."""

    fn: Callable[..., Awaitable[Any] | Any]
    name: str
    summary: str                       # one-line description for the system prompt
    description: str                   # full description shown to the model
    permission: str = "chat"          # "chat" | "cowork" | "full"
    guideline: str | None = None       # optional context-sensitive prompt guideline


# ── Tool implementations ───────────────────────────────────────────────────────

def _calculator(expression: str) -> str:
    if not expression:
        return "Error: expression is required"
    try:
        result = _safe_eval(expression)
        if isinstance(result, float):
            formatted = f"{result:g}"
            if "." in formatted or "e" in formatted.lower():
                return f"{expression} = {float(formatted)}"
            return f"{expression} = {int(float(formatted))}"
        return f"{expression} = {result}"
    except ValueError as e:
        return f"Error: {e}"
    except Exception as e:
        return f"Error: Evaluation error: {e}"


async def _web_search(query: str, max_results: int = 5) -> str:
    if not query:
        return "Error: query is required"
    result = await _web_search_run({"query": query, "max_results": min(max_results, 10)})
    if "error" in result:
        return f"Error: {result['error']}"
    lines = []
    for i, r in enumerate(result.get("results", []), 1):
        lines.append(f"{i}. {r.get('title', '')}\n   {r.get('url', '')}\n   {r.get('content', r.get('snippet', ''))[:200]}")
    return "\n\n".join(lines) if lines else "No results found."


async def _fetch_page(url: str) -> str:
    if not url:
        return "Error: url is required"
    result = await _web_fetch_run({"url": url})
    if "error" in result:
        return f"Error: {result['error']}"
    content = result.get("content", "")
    title = result.get("title", "")
    return f"Title: {title}\n\n{content[:4000]}"


async def _http_request(method: str, url: str, headers: str = "", params: str = "",
                        body: str = "", timeout: int = 30) -> str:
    import json as _json
    method = (method or "GET").upper()
    if not url:
        return "Error: url is required"
    try:
        hdrs = _json.loads(headers) if headers else {}
    except Exception:
        return f"Error: headers must be a JSON object, got: {headers[:100]}"
    try:
        prms = _json.loads(params) if params else None
    except Exception:
        return f"Error: params must be a JSON object, got: {params[:100]}"
    try:
        async with httpx.AsyncClient(timeout=min(max(timeout, 5), 120), follow_redirects=True) as client:
            resp = await client.request(method, url, headers=hdrs, params=prms,
                                        content=body if body else None)
        text = resp.text[:4000]
        return f"HTTP {resp.status_code} {resp.reason_phrase}\nURL: {resp.url}\nHeaders: {dict(resp.headers)}\n\n{text}"
    except httpx.HTTPError as e:
        return f"Error: {e}"
    except Exception as e:
        return f"Error: {e}"


async def _workspace_list(path: str = "/") -> str:
    result = await _workspace_run({"op": "list", "path": path})
    if "error" in result:
        return f"Error: {result['error']}"
    items = result.get("items", [])
    lines = []
    for it in items:
        kind = "dir" if it["type"] == "dir" else "file"
        lines.append(f"{kind} {it['name']}" + (f" ({it['size']} bytes)" if it["type"] == "file" else ""))
    return "\n".join(lines) if lines else "(empty)"


async def _workspace_read(path: str) -> str:
    result = await _workspace_run({"op": "read", "path": path})
    if "error" in result:
        return f"Error: {result['error']}"
    return result.get("content", "")


async def _workspace_write(path: str, content: str) -> str:
    result = await _workspace_run({"op": "write", "path": path, "content": content})
    if "error" in result:
        return f"Error: {result['error']}"
    return f"Wrote {len(content)} bytes to {path}"


async def _workspace_exec(command: str, cwd: str = "/", timeout: int = 60) -> str:
    result = await _workspace_run({"op": "exec", "command": command, "cwd": cwd, "timeout": timeout})
    if "error" in result:
        return f"Error: {result['error']}"
    out = result.get("stdout", "")
    err = result.get("stderr", "")
    rc = result.get("returncode", 0)
    text = f"$ {command}\n[exit {rc}]\n{out}"
    if err:
        text += f"\n--- stderr ---\n{err}"
    return text


async def _background_task(goal: str, session_id: str = "") -> str:
    import asyncio as _asyncio
    import uuid as _uuid
    from cortex.scheduler import record_task, update_task_status
    from cortex.memory import create_session as _create_session

    if not goal.strip():
        return "Error: goal is required"

    sid = session_id or _create_session("default", goal[:40])
    stream_id = _uuid.uuid4().hex[:12]
    task_record = {
        "id": stream_id,
        "kind": "background",
        "source": "agent",
        "prompt": goal[:200],
        "session_id": sid,
        "status": "queued",
    }
    record_task(task_record)

    from cortex.agent import get_agent
    agent = get_agent()
    _asyncio.create_task(agent._process_message({
        "user": "default",
        "text": goal,
        "mode": "cowork-full",
        "session_id": sid,
        "stream_id": stream_id,
        "task_id": stream_id,
    }))

    return f"Started background task (id={stream_id}) in session {sid}. It will run autonomously and appear in the Tasks page when done."


def _schedule_create(prompt: str, kind: str = "every", interval: str = "60m",
                     at: str = "", cron: str = "", name: str = "",
                     session_id: str = "") -> str:
    from cortex.scheduler import add_task

    if not prompt.strip():
        return "Error: prompt is required"

    task = {
        "kind": kind,
        "prompt": prompt,
        "name": name or prompt[:40],
        "session_id": session_id,
        "user": "default",
        "mode": "cowork-full",
    }
    if kind == "every":
        task["interval"] = interval
    elif kind == "at":
        task["at"] = at
        task["auto_delete"] = True
    elif kind == "cron":
        task["cron"] = cron

    task_id = add_task(task)
    return f"Scheduled task '{name or prompt[:40]}' (id={task_id}, kind={kind}). The agent will run this autonomously."


def _schedule_list() -> str:
    from cortex.scheduler import get_tasks

    tasks = get_tasks()
    if not tasks:
        return "No scheduled tasks."

    lines = []
    for t in tasks:
        status = "disabled" if t.get("disabled") else "active"
        kind = t.get("kind", "every")
        sched = ""
        if kind == "every":
            sched = f"every {t.get('interval', t.get('interval_minutes', 60))}"
        elif kind == "at":
            sched = f"at {t.get('at', '?')}"
        elif kind == "cron":
            sched = f"cron {t.get('cron', '?')}"
        name = t.get("name", "?")
        prompt = t.get("prompt", "")[:50]
        lines.append(f"[{t['id']}] {name} ({kind}: {sched}, {status}) — {prompt}")
    return "\n".join(lines)


def _schedule_remove(task_id: str) -> str:
    from cortex.scheduler import remove_task

    if remove_task(task_id):
        return f"Removed scheduled task {task_id}."
    return f"Error: task {task_id} not found."


# ── Tool registry — metadata exported at the definition site ───────────────────

TOOLS: list[ToolSpec] = [
    ToolSpec(
        fn=_calculator, name="calculator",
        summary="Evaluate a math expression (e.g. '2 + 2', 'sqrt(144)').",
        description="Evaluate a mathematical expression. Examples: '2 + 2', 'sqrt(144)', 'pi * 5^2'.",
        permission="chat",
        guideline="Use calculator for arithmetic rather than computing by hand.",
    ),
    ToolSpec(
        fn=_web_search, name="web_search",
        summary="Search the web; returns titles, URLs, and snippets.",
        description="Search the web for real-time information. Returns titles, URLs, and snippets.",
        permission="chat",
        guideline="web_search reads web content server-side via Ollama Cloud — not a direct request from the user's machine.",
    ),
    ToolSpec(
        fn=_fetch_page, name="fetch_page",
        summary="Extract main text + links from a web page (Ollama server-side scraping).",
        description="Extract the main text content and links from a web page via Ollama Cloud's "
                    "server-side page scraping. For READING a page's content — not for making direct "
                    "HTTP requests. The page is fetched from Ollama's infrastructure, so any IP/location "
                    "the page reports is Ollama's egress, not the container's or the user's. For a direct "
                    "HTTP request with control over method, headers, params, and body, use http_request.",
        permission="chat",
        guideline="fetch_page scrapes a web page server-side via Ollama Cloud — for reading page content, not direct requests.",
    ),
    ToolSpec(
        fn=_http_request, name="http_request",
        summary="Make a direct HTTP request from the container (any method, headers, body).",
        description="Make a real HTTP request from the container using httpx. The request originates "
                    "from the container's network (egress through the configured proxy), NOT from the "
                    "user's browser. Use this to call APIs/endpoints directly with full control over "
                    "method, headers, params, and body.\n\n"
                    "Args:\n"
                    "    method: HTTP method — GET, POST, PUT, PATCH, or DELETE.\n"
                    "    url: Full URL including scheme.\n"
                    "    headers: Optional JSON object of request headers, e.g. '{\"Authorization\":\"Bearer x\"}'.\n"
                    "    params: Optional JSON object of query parameters.\n"
                    "    body: Optional request body (string). For JSON bodies, pass a JSON string and set Content-Type: application/json in headers.\n"
                    "    timeout: Timeout in seconds (default 30, clamped to 5-120).\n\n"
                    "Returns: 'HTTP <status>\\nURL: <final>\\nHeaders: {...}\\n\\n<body truncated to 4000 chars>'.",
        permission="cowork",
        guideline="http_request makes direct HTTP requests from the container's network, not the user's browser.",
    ),
    ToolSpec(
        fn=_workspace_list, name="workspace_list",
        summary="List files and directories in the workspace.",
        description="List files and directories in the workspace.",
        permission="chat",
    ),
    ToolSpec(
        fn=_workspace_read, name="workspace_read",
        summary="Read a file from the workspace.",
        description="Read a file from the workspace.",
        permission="chat",
        guideline="Use workspace_list / workspace_read to inspect files in the workspace.",
    ),
    ToolSpec(
        fn=_workspace_write, name="workspace_write",
        summary="Write content to a file in the workspace (Cowork Full).",
        description="Write content to a file in the workspace (Cowork mode only).",
        permission="full",
        guideline="Use workspace_write to create or overwrite files in the workspace.",
    ),
    ToolSpec(
        fn=_workspace_exec, name="workspace_exec",
        summary="Run a shell command in the workspace (Cowork Full).",
        description="Run a shell command in the workspace (Cowork mode only).",
        permission="full",
        guideline="Use workspace_exec to run shell commands in the workspace; prefer read tools first.",
    ),
    ToolSpec(
        fn=_background_task, name="background_task",
        summary="Delegate a sub-task to run autonomously in the background.",
        description="Delegate a sub-task to run in the background while you continue the conversation. "
                    "Like splitting a project into chunks that run together. You'll be notified when it "
                    "finishes.\n\n"
                    "Args:\n"
                    "    goal: The goal/instruction for the background task (required).\n"
                    "    session_id: Optional session to run in. Empty = new isolated session.\n\n"
                    "Example: background_task(goal=\"Research our three competitors' pricing models and "
                    "write a summary\")",
        permission="chat",
        guideline="Use background_task to delegate a sub-task that runs autonomously while you continue.",
    ),
    ToolSpec(
        fn=_schedule_create, name="schedule_create",
        summary="Schedule a task to run later (one-shot, interval, or cron).",
        description="Schedule the agent to run a task later. The agent wakes up and runs the prompt "
                    "autonomously (like a cron job).\n\n"
                    "Args:\n"
                    "    prompt: The instruction to run when the task fires (required).\n"
                    "    kind: 'at' (one-shot), 'every' (recurring interval), or 'cron' (cron expression).\n"
                    "    interval: For kind='every' — duration like '10m', '1h', '2d'. Default '60m'.\n"
                    "    at: For kind='at' — ISO 8601 timestamp (e.g. '2026-01-01T09:00:00Z') or relative "
                    "duration like '20m' (20 minutes from now).\n"
                    "    cron: For kind='cron' — 5-field cron expression (min hour day month dow). Use * "
                    "for wildcard. Example: '0 9 * * 1' = every Monday 9 AM.\n"
                    "    name: Optional friendly name for the task.\n"
                    "    session_id: Optional session to run in. Empty = new isolated session.\n\n"
                    "Returns the created task ID. Examples:\n"
                    "    schedule_create(prompt=\"Check inbox\", kind=\"every\", interval=\"30m\")\n"
                    "    schedule_create(prompt=\"Daily standup\", kind=\"cron\", cron=\"0 9 * * *\")\n"
                    "    schedule_create(prompt=\"Remind me in 20m\", kind=\"at\", at=\"20m\")",
        permission="chat",
        guideline="Use schedule_create to schedule a task for later (one-shot, interval, or cron).",
    ),
    ToolSpec(
        fn=_schedule_list, name="schedule_list",
        summary="List scheduled tasks.",
        description="List all scheduled tasks (cron jobs). Returns each task's ID, name, kind, schedule, and next-run status.",
        permission="chat",
    ),
    ToolSpec(
        fn=_schedule_remove, name="schedule_remove",
        summary="Remove a scheduled task by ID.",
        description="Remove a scheduled task by its ID. Use schedule_list first to find the ID.",
        permission="chat",
    ),
]


# ── Discovery + LangChain tool construction ────────────────────────────────────

_PERMISSION_RANK = {"chat": 0, "cowork-ask": 1, "cowork-full": 2}


def _allowed(permission: str, mode: str) -> bool:
    """A tool is available in a mode if the mode is permissive enough for it."""
    need = {"chat": 0, "cowork": 1, "full": 2}[permission]
    have = _PERMISSION_RANK.get(mode, 0)
    return have >= need


def get_builtin_specs(mode: str = "chat") -> list[ToolSpec]:
    """Return the ToolSpecs available for the given mode (filtered by permission)."""
    return [s for s in TOOLS if _allowed(s.permission, mode)]


def _build_tool(spec: ToolSpec):
    """Wrap a ToolSpec's fn into a LangChain StructuredTool with its metadata."""
    if inspect.iscoroutinefunction(spec.fn):
        return StructuredTool.from_function(
            spec.fn, name=spec.name, description=spec.description, coroutine=spec.fn,
        )
    return StructuredTool.from_function(
        spec.fn, name=spec.name, description=spec.description,
    )


def get_builtin_tools(mode: str = "chat") -> list:
    """Return LangChain tools available for the given mode (filtered by permission)."""
    return [_build_tool(s) for s in get_builtin_specs(mode)]


def tool_manifest(mode: str = "chat") -> list[dict]:
    """Export a serializable manifest (name, summary, description, permission) for UI/API."""
    return [
        {
            "name": s.name,
            "summary": s.summary,
            "description": s.description,
            "permission": s.permission,
            "modes": [m for m in ("chat", "cowork-ask", "cowork-full") if _allowed(s.permission, m)],
        }
        for s in TOOLS
    ]