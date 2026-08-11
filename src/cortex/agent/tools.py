"""Built-in tools. Each exports its metadata via ToolSpec at the definition site.

Every tool implementation lives here as a private function (_calculator,
_http_request, etc.) and is registered in the TOOLS list at the bottom of
this file. The TOOLS list is the single source of truth for what the
agent can call — the system prompt builder and discovery layer read from
it dynamically, with no hardcoded tool names anywhere else.

Web search/page-fetch are deliberately NOT built-in tools here — they come
from the Exa MCP server (cortex/mcp/defaults.toml) instead, so the search
provider is a config swap, not a code change, and the agent doesn't see two
overlapping search tools at once.
"""

import os

from cortex.tools.spec import ToolSpec, get_current_session, get_current_user
import httpx

from cortex.tools.builtin.calculator import _safe_eval
from cortex.tools.builtin.workspace import run as _workspace_run

_SANDBOX_URL = os.environ.get("SANDBOX_URL", "http://sandbox:8104")

# Shared cap on how much raw text a single tool result hands back to the
# model -- keeps one tool call from blowing the context budget on a large
# page/response. 16000 chars (~4000 tokens) is generous enough for a real
# page's content (confirmed against a live Hetzner listing that needed
# ~15000 chars to reach its actual price table, past the nav/menu chrome)
# without being unbounded.
_MAX_TOOL_OUTPUT = 16000


async def _get_secret(name: str) -> str | None:
    """Fetch a secret, scoped to whichever skill is currently executing (if any).

    No env-var fallback — see cortex.vault's docstring for why that was removed.
    """
    from cortex.skills.runtime import _current_skill
    from cortex.vault import get_secret as _vault_get_secret
    return await _vault_get_secret(name, skill=_current_skill.get())

# ── Tool implementations ───────────────────────────────────────────────────────

def _calculator(expression: str) -> str:
    """Evaluate a mathematical expression safely using AST parsing.

    Delegates to _safe_eval() which only allows numbers, basic operators,
    parentheses, and a whitelist of math functions/constants.

    Args:
        expression: Math expression string, e.g. "2 + 2" or "sqrt(144)".

    Returns:
        Formatted result string, or an error message.
    """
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


async def _http_request(method: str, url: str, headers: str = "", params: str = "",
                        body: str = "", timeout: int = 30) -> str:
    """Makes the real network call in `sandbox`, not here -- an agent-chosen
    URL needs the same structural egress gating workspace_exec gets, not
    cortex's own advisory HTTPS_PROXY. See sandbox_service's /fetch."""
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
    async with httpx.AsyncClient(timeout=min(max(timeout, 5), 120) + 10) as client:
        try:
            resp = await client.post(f"{_SANDBOX_URL}/fetch", json={
                "method": method, "url": url, "headers": hdrs, "params": prms,
                "body": body or None, "timeout": min(max(timeout, 5), 120),
                "session_id": get_current_session(),
            })
        except httpx.TimeoutException:
            return "Error: sandbox did not respond in time"
        except httpx.ConnectError as e:
            return f"Error: sandbox unreachable: {e}"
        resp.raise_for_status()
        data = resp.json()
    if "error" in data:
        return f"Error: {data['error']}"
    text = data["text"][:_MAX_TOOL_OUTPUT]
    return f"HTTP {data['status_code']} {data['reason_phrase']}\nURL: {data['url']}\nHeaders: {data['headers']}\n\n{text}"


async def _workspace_list(path: str = "/") -> str:
    """List files and directories in the workspace.

    Args:
        path: Directory path relative to workspace root.

    Returns:
        Formatted listing with type (dir/file) and size for files.
    """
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
    """Read a file from the workspace.

    Args:
        path: File path relative to workspace root.

    Returns:
        File contents as a string.
    """
    result = await _workspace_run({"op": "read", "path": path})
    if "error" in result:
        return f"Error: {result['error']}"
    return result.get("content", "")


async def _workspace_write(path: str, content: str) -> str:
    """Write content to a file in the workspace.

    Args:
        path: File path relative to workspace root.
        content: Content to write.

    Returns:
        Confirmation with byte count.
    """
    result = await _workspace_run({"op": "write", "path": path, "content": content})
    if "error" in result:
        return f"Error: {result['error']}"
    return f"Wrote {len(content)} bytes to {path}"


async def _workspace_exec(command: str, cwd: str = "/", timeout: int = 60) -> str:
    """Run a shell command in the sandbox container.

    The command executes in the sandbox container (not cortex), which has
    no network route out except through kernel's CONNECT proxy and no
    access to vault secrets or the skills active/ directory.

    Args:
        command: Shell command to execute.
        cwd: Working directory (relative to workspace root).
        timeout: Timeout in seconds.

    Returns:
        Formatted output with exit code, stdout, and stderr.
    """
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
    """Delegate a sub-task to run autonomously in the background.

    Creates an isolated session and fires an agent turn that runs
    independently. Results appear in the Tasks page when done.

    Args:
        goal: The instruction for the background task.
        session_id: Optional existing session to run in; empty = new session.

    Returns:
        Confirmation with the background task's stream_id.
    """
    import asyncio as _asyncio
    import uuid as _uuid
    from cortex.scheduler.ledger import record_task, update_task_status
    from cortex.memory import create_session as _create_session

    if not goal.strip():
        return "Error: goal is required"

    sid = session_id or _create_session(get_current_user(), goal[:40])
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

    from cortex.agent.loop import get_agent
    from cortex.mode import get_mode
    agent = get_agent()
    _asyncio.create_task(agent._process_message({
        # get_current_user(), not a hardcoded "default" -- same class of bug
        # as the mode line below: this used to always run background tasks
        # under the wrong user bucket, so they'd be created but invisible
        # in the caller's own session list.
        "user": get_current_user(),
        "text": goal,
        # Inherit the calling session's own tier -- delegation, not
        # escalation. background_task has capability=None (callable from any
        # mode), so hardcoding a higher tier here would let a basic-mode
        # session grant itself dangerous-mode access just by delegating to
        # itself. get_mode() defaults to session_id="default" when called
        # bare -- must pass the real caller's session explicitly, or this
        # reads the unrelated "default" session's tier instead.
        "mode": get_mode(get_current_session()),
        "session_id": sid,
        "stream_id": stream_id,
        "task_id": stream_id,
    }))

    return f"Started background task (id={stream_id}) in session {sid}. It will run autonomously and appear in the Tasks page when done."


def _schedule_create(prompt: str, kind: str = "every", interval: str = "60m",
                     at: str = "", cron: str = "", name: str = "",
                     session_id: str = "") -> str:
    """Schedule a task to run later (one-shot, recurring, or cron).

    Args:
        prompt: The instruction to run when the task fires.
        kind: 'at' (one-shot), 'every' (recurring interval), or 'cron'.
        interval: For kind='every' — duration like '10m', '1h', '2d'.
        at: For kind='at' — ISO timestamp or relative duration like '20m'.
        cron: For kind='cron' — 5-field cron expression.
        name: Optional friendly name.
        session_id: Optional session to run in.

    Returns:
        Confirmation with the created task ID.
    """
    from cortex.scheduler import add_task
    from cortex.mode import get_mode

    if not prompt.strip():
        return "Error: prompt is required"

    # Freeze the *calling* session's own tier onto the task now, at creation
    # time -- not "dangerous" unconditionally. schedule_create itself has
    # capability=None (callable from any mode), so hardcoding a higher tier
    # here would let a basic/ask-mode session grant a future run dangerous
    # access just by scheduling it -- the same self-escalation
    # background_task already guards against by inheriting get_mode().
    # Scheduled tasks have no live session to read a tier from once they
    # fire, so this snapshot is the only chance to capture it.
    task = {
        "kind": kind,
        "prompt": prompt,
        "name": name or prompt[:40],
        "session_id": session_id,
        "user": get_current_user(),
        "mode": get_mode(get_current_session()),
    }
    if kind == "every":
        task["interval"] = interval
    elif kind == "at":
        task["at"] = at
        task["auto_delete"] = True
    elif kind == "cron":
        task["cron"] = cron

    task_id = add_task(task)
    return (f"Scheduled task '{name or prompt[:40]}' (id={task_id}, kind={kind}). "
            f"It will run autonomously with this session's current tier ({task['mode']}).")


def _schedule_list() -> str:
    """List all scheduled tasks with their status and schedule.

    Returns:
        Formatted list of tasks, or a message if none exist.
    """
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
    """Remove a scheduled task by its ID.

    Args:
        task_id: The task ID (from schedule_list).

    Returns:
        Confirmation or error message.
    """
    from cortex.scheduler import remove_task

    if remove_task(task_id):
        return f"Removed scheduled task {task_id}."
    return f"Error: task {task_id} not found."


def _skill_propose(name: str, summary: str, description: str, prompt: str = "", code: str = "") -> str:
    """Propose a new skill (prompt and/or code) for human review.

    Writes the proposal to pending/<id>/ on the data volume. The skill
    is NOT active until a human approves it on the /skills page.

    Args:
        name: Short snake_case identifier.
        summary: One-line description for the tool list.
        description: Full description shown to the agent.
        prompt: Optional SKILL.md markdown (procedure/workflow).
        code: Optional skill.py Python source with TOOLS list.

    Returns:
        Confirmation with the proposal ID, or an error message.
    """
    from cortex.skills.registry import propose_skill

    if not name.strip():
        return "Error: name is required"
    if not prompt.strip() and not code.strip():
        return "Error: provide at least one of prompt (SKILL.md text) or code (skill.py)"
    try:
        proposal_id = propose_skill(name, summary, description, prompt=prompt, code=code, proposer="agent")
    except ValueError as e:
        return f"Error: {e}"
    return (f"Proposed skill '{name}' (id={proposal_id}). It is awaiting human review on the "
            f"/skills page and is NOT active yet — you cannot call it until it's approved. "
            f"Tell the user a skill is waiting for review.")


def _skill_withdraw(name: str) -> str:
    """Withdraw one of your own pending (not-yet-approved) skill proposals.

    Only ever touches pending/ -- there is no way to delete or edit an
    active skill from here (review-then-hash-pin is the security boundary;
    see registry.py's module docstring). Use this when a proposal is
    outdated (you're replacing it with a better approach) or was a mistake
    -- otherwise a stale duplicate just sits in "Pending review" forever
    with no way for the human to tell it apart from one still worth
    reviewing.

    Args:
        name: The skill's name (matches by slug, not proposal id).

    Returns:
        Confirmation, or an error if nothing pending matches.
    """
    from cortex.skills.registry import list_pending, delete_pending
    from cortex.skills.util import slugify

    slug = slugify(name)
    matches = [p for p in list_pending() if p.get("name") == slug]
    if not matches:
        return f"Error: no pending proposal named '{name}' (use skill_list to see what's pending)."
    for p in matches:
        delete_pending(p["id"])
    return f"Withdrew {len(matches)} pending proposal(s) named '{name}'."


def _skill_list() -> str:
    """List active, pending, and recently rejected skills.

    Returns:
        Formatted multi-section listing.
    """
    from cortex.skills.registry import list_active, list_pending, list_rejected

    lines = ["Active skills:"]
    active = list_active()
    if not active:
        lines.append("  (none)")
    for s in active:
        requires = s.get("requires", {})
        secrets = ", ".join(requires.get("secrets", [])) or "none"
        config = ", ".join(c["name"] for c in requires.get("config", [])) or "none"
        lines.append(f"  - {s['name']} (v{s.get('version', 1)}) — {s['summary']} "
                     f"[secrets: {secrets}] [config: {config}]")

    pending = list_pending()
    lines.append("\nPending review:")
    if not pending:
        lines.append("  (none)")
    for p in pending:
        lines.append(f"  - [{p['id']}] {p['name']} — {p['summary']}")

    rejected = list_rejected()
    if rejected:
        lines.append("\nRecently rejected:")
        for r in rejected[:5]:
            reason = r.get("reason") or "(no reason given)"
            lines.append(f"  - [{r['id']}] {r['name']} — rejected: {reason}")

    return "\n".join(lines)


def _skill_read(name: str) -> str:
    """Read the source files of an active skill.

    Args:
        name: The skill's name.

    Returns:
        Full source of skill.py and/or SKILL.md, or an error message.
    """
    from cortex.skills.registry import read_skill_files

    files = read_skill_files(name)
    if not files:
        return f"Error: no active skill named '{name}'. Use skill_list to see what's available."
    return "\n\n".join(f"--- {fname} ---\n{content}" for fname, content in files.items())


def _skill_configure(name: str, key: str, value: str) -> str:
    """Set a non-secret config value for an active skill.

    Config values are runtime data set after approval — not hashed, so
    no re-review is needed. Unlike secrets, the agent may set these
    directly without human approval.

    Args:
        name: The skill's name.
        key: The config option name (must be declared in REQUIRES).
        value: The value to set.

    Returns:
        Confirmation or error message.
    """
    from cortex.skills.registry import write_config

    try:
        write_config(name, key, value)
    except ValueError as e:
        return f"Error: {e}"
    return f"Set config '{key}' for skill '{name}'. It's visible next turn — not a secret, so no review needed."


async def _vault_request(name: str, reason: str = "") -> str:
    """Ask the user to add a secret to the vault.

    The agent can never read or set vault secrets directly — this
    surfaces a banner in the chat UI linking to Settings.

    Args:
        name: The vault key name, e.g. 'RESEND_API_KEY'.
        reason: Human-readable explanation of what it's for.

    Returns:
        Confirmation or a message that the secret is already set.
    """
    from cortex.vault.requests import add_request

    if not name.strip():
        return "Error: name is required"
    req_id = await add_request(name.strip(), reason)
    if not req_id:
        return f"'{name}' is already set in the vault — no request needed."
    return (f"Requested secret '{name}' from the user (id={req_id}). A banner is now showing in "
            f"their chat UI linking to Settings. Tell the user what it's for and wait for them "
            f"to add it before writing a skill that depends on it.")


def _remember(fact: str) -> str:
    """Save a durable fact about the user or their preferences.

    Facts are shown to the agent in every future system prompt.
    Use for durable context, not one-off task state.

    Args:
        fact: The fact to remember.

    Returns:
        Confirmation or error message.
    """
    from cortex.memory import add_fact

    if not fact.strip():
        return "Error: fact is required"
    add_fact(get_current_user(), fact.strip(), source="agent")
    return f"Remembered: {fact.strip()}"


def _update_fact(old_fact: str, new_fact: str) -> str:
    """Replace a stale remembered fact with a corrected one.

    Args:
        old_fact: Text that identifies the existing fact to replace (a
            distinctive word or phrase from it is enough — matched
            case-insensitively as a substring, not required to be exact).
        new_fact: The corrected fact text.

    Returns:
        Confirmation, or a note that nothing matched (falls back to
        remembering new_fact as a new fact so the correction isn't lost).
    """
    from cortex.memory import update_fact, add_fact

    if not old_fact.strip() or not new_fact.strip():
        return "Error: both old_fact and new_fact are required"
    user = get_current_user()
    if update_fact(user, old_fact.strip(), new_fact.strip()):
        return f"Updated fact to: {new_fact.strip()}"
    add_fact(user, new_fact.strip(), source="agent")
    return (f"No existing fact matched '{old_fact.strip()}' -- remembered "
            f"'{new_fact.strip()}' as a new fact instead.")


def _session_search(query: str, limit: int = 5) -> str:
    """Search past conversations by title or content.

    No search index -- this app is single-user and single-operator, so a
    plain scan over session titles and decoded checkpoint messages is cheap
    enough; building an index would be speculative infra for a personal-
    scale data volume. Capped at the 100 most recently updated sessions so
    a query never has to decode an unbounded amount of history.

    Args:
        query: Text to search for, case-insensitive.
        limit: Max matching sessions to return (default 5).

    Returns:
        Matching sessions with id, title, updated time, and a short snippet
        of the matching text, or a message if nothing matched.
    """
    from cortex.memory import list_sessions
    from cortex.agent.messages import load_thread_messages

    q = query.strip().lower()
    if not q:
        return "Error: query is required"

    sessions = sorted(list_sessions(get_current_user()), key=lambda s: s.get("updated", ""), reverse=True)[:100]
    matches = []
    for s in sessions:
        title = s.get("title", "")
        if q in title.lower():
            matches.append((s["id"], title, s.get("updated", ""), title))
            continue
        for m in load_thread_messages(s["id"]):
            # search_text includes inlined attachment content (e.g. an
            # uploaded file's text); content is the caption-only display
            # text -- see messages.py's _display_text vs _full_text.
            content = m.get("search_text") or m.get("content") or ""
            if isinstance(content, str) and q in content.lower():
                idx = content.lower().index(q)
                snippet = content[max(0, idx - 40):idx + len(q) + 40].strip()
                matches.append((s["id"], title, s.get("updated", ""), f"…{snippet}…"))
                break
        if len(matches) >= limit:
            break

    if not matches:
        return f"No sessions found matching '{query}'."
    lines = [f"{sid} — \"{title}\" ({updated})\n   {snippet}" for sid, title, updated, snippet in matches[:limit]]
    return "\n\n".join(lines)


def _browser_control_error() -> str | None:
    """None if the agent may drive the browser right now, else an error
    string — refused while a human holds take-control (see cortex.browser.control)."""
    from cortex.browser.control import is_held
    if is_held(get_current_session()):
        return "Error: the user currently has control of the browser panel. Wait for them to return control."
    return None


async def _browser_open(url: str) -> str:
    """Open a URL in the supervised browser.

    The browser is visible to the user in a live panel. State (cookies,
    tabs, scroll position) persists across calls within this chat.

    Args:
        url: The URL to navigate to.

    Returns:
        Confirmation or error message.
    """
    from cortex.browser.session import open_url

    if (err := _browser_control_error()):
        return err
    if not url.strip():
        return "Error: url is required"
    try:
        await open_url(get_current_session(), url)
    except Exception as e:
        msg = str(e)
        if "timed out" in msg:
            # agent-browser's `open` waits on the page's `load` event, not
            # networkidle -- some sites (anti-bot JS challenges, long-poll
            # analytics) render visible content immediately but never fire
            # `load`, so this timeout does NOT mean navigation failed. Say
            # so and give the model a next step instead of a bare failure
            # that reads as "nothing happened" (confirmed live: the page
            # had in fact loaded despite this error).
            return (
                f"Warning: {url} timed out loading, but may have navigated anyway. "
                "Check with browser_read or browser_screenshot before assuming it failed."
            )
        return f"Error: {e}"
    return f"Opened {url}. The user can watch (and take control of) this in the browser panel."


async def _stale_ref_error(base: str, selector: str) -> str:
    """A ref-based selector failed -- refs go stale fast on re-rendering
    pages (confirmed live against Gmail's inbox list), so append a fresh
    snapshot rather than making the caller take a whole extra turn."""
    if not selector.strip().startswith("@"):
        return base
    from cortex.browser.session import read_interactive
    try:
        fresh = await read_interactive(get_current_session())
    except Exception:
        return base
    return f"{base}\n\n'{selector}' is stale. Fresh refs:\n{fresh[:_MAX_TOOL_OUTPUT]}"


async def _browser_click(selector: str) -> str:
    """Click an element in the browser by CSS selector, XPath, or ref.

    On a failed ref click, falls back to a coordinate click at the
    element's bounding box -- confirmed live that a real, visible element
    (a cookie-consent button, likely shadow-DOM-based) can resolve fine for
    get_box/get_html but still fail click's own DOM resolution."""
    from cortex.browser.session import click, get_box, mouse_click_at

    if (err := _browser_control_error()):
        return err
    if not selector.strip():
        return "Error: selector is required"
    try:
        await click(get_current_session(), selector)
    except Exception as e:
        box = await get_box(get_current_session(), selector)
        if box:
            x, y, w, h = box
            await mouse_click_at(get_current_session(), x + w / 2, y + h / 2)
            return f"Clicked {selector} (via coordinates -- its normal click target failed to resolve)."
        return await _stale_ref_error(f"Error: {e}", selector)
    return f"Clicked {selector}."


async def _browser_type(selector: str, text: str) -> str:
    """Type text into a browser form field by CSS selector, XPath, or ref."""
    from cortex.browser.session import fill

    if (err := _browser_control_error()):
        return err
    if not selector.strip():
        return "Error: selector is required"
    try:
        await fill(get_current_session(), selector, text)
    except Exception as e:
        return await _stale_ref_error(f"Error: {e}", selector)
    return f"Typed into {selector}."


async def _browser_read() -> str:
    """Read the current browser page's visible text content.

    Retries internally on an empty-but-navigated page before returning to
    the model -- browser_open's own subprocess timeout was cut down
    (browser/session.py's _OPEN_TIMEOUT) on the finding that agent-browser's
    persistent browser keeps navigating in the background regardless of
    whether our CLI wrapper is still waiting on it, so browser_read (not
    browser_open) is now the actual readiness gate: a short mechanical
    retry-with-backoff here is cheaper and more reliable than counting on
    the model to notice an empty result and decide to call this again. See
    BUGS.md #8 and claude-plans -- this mirrors Playwright MCP's pattern of
    treating "wait for content" as its own concern, not something a
    navigate call blocks on.
    """
    import asyncio as _asyncio
    from cortex.browser.session import read, list_tabs

    if (err := _browser_control_error()):
        return err

    # Only an empty/still-settling result is worth retrying -- a genuine
    # RPC error (sandbox unreachable, agent-browser crashed) should surface
    # immediately with its real message, not get silently swallowed into a
    # misleading "(empty page)" after retrying something that was never
    # going to succeed.
    text = None
    for attempt, delay in enumerate((0, 1.0, 2.0)):
        if delay:
            await _asyncio.sleep(delay)
        try:
            raw = (await read(get_current_session())).strip()
        except Exception as e:
            msg = str(e)
            if "timed out" in msg and attempt < 2:
                continue  # a timed-out snapshot is itself a "still settling" signal -- retry
            if "timed out" in msg:
                return "Warning: browser_read timed out. Try browser_screenshot, or retry in a moment."
            return f"Error: {e}"
        if raw and raw != "(empty page)":
            text = raw
            break

    if text is None:
        # A blank snapshot has two different causes needing opposite advice:
        # still settling (retry/screenshot), or no page ever opened in this
        # browser incarnation -- e.g. right after a sandbox restart. The
        # active tab's URL tells them apart cheaply (a real page mid-load
        # still has its target URL; only a never-navigated tab is
        # about:blank), so check it instead of guessing.
        try:
            tabs = await list_tabs(get_current_session())
        except Exception:
            tabs = []
        current_url = next((t.get("url", "") for t in tabs if t.get("active")), "")
        if not tabs or current_url in ("", "about:blank"):
            return "(empty page) -- no page is open (still on about:blank). Call browser_open with a URL first."
        return ("(empty page) -- still not ready after retrying for ~3s. Try browser_screenshot, "
                "or call browser_read again after a moment.")
    return text[:_MAX_TOOL_OUTPUT]


async def _browser_tabs() -> str:
    """List the browser's open tabs."""
    from cortex.browser.session import list_tabs

    if (err := _browser_control_error()):
        return err
    try:
        tabs = await list_tabs(get_current_session())
    except Exception as e:
        return f"Error: {e}"
    if not tabs:
        return "No tabs open."
    lines = []
    for t in tabs:
        marker = "* " if t.get("active") else "  "
        lines.append(f"{marker}{t.get('tabId')}: {t.get('title') or '(no title)'} -- {t.get('url')}")
    return "\n".join(lines)


async def _browser_switch_tab(tab_id: str) -> str:
    """Switch the browser's active tab -- tab_id from browser_tabs."""
    from cortex.browser.session import switch_tab

    if (err := _browser_control_error()):
        return err
    if not tab_id.strip():
        return "Error: tab_id is required"
    try:
        await switch_tab(get_current_session(), tab_id)
    except Exception as e:
        return f"Error: {e}"
    return f"Switched to tab {tab_id}."


async def _browser_screenshot() -> str:
    """Take a screenshot of the current browser page and show it inline.

    For vision-capable models, the image is returned as a data URI so the
    model can "see" the page. For text-only models, the image is stored as
    an artifact for the user to view inline. In both cases the artifact is
    persisted to disk so it survives restarts.

    Returns:
        An ARTIFACT: marker string (text models) or a data URI (vision models).
    """
    import base64
    import tempfile
    import os as _os
    from cortex.browser.session import screenshot_png
    from cortex.agent.artifacts import store
    from cortex.agent.models import _supports_vision
    from cortex.tools.spec import get_current_model

    if (err := _browser_control_error()):
        return err
    try:
        fd, path = tempfile.mkstemp(suffix=".png")
        _os.close(fd)
        png_bytes = await screenshot_png(get_current_session(), path)
        _os.unlink(path)
    except Exception as e:
        return f"Error: {e}"
    b64 = base64.b64encode(png_bytes).decode()
    img_tag = f'<img src="data:image/png;base64,{b64}" style="max-width:100%;display:block">'
    # Always store as artifact FIRST so it survives restarts and reloads.
    # The artifact content IS the rendered img_tag so both vision and non-vision
    # models end up showing a screenshot artifact on reload. For vision models,
    # we additionally return the data URI directly so the model can "see" it
    # in its own context.
    artifact_id = store("html", img_tag, title="Browser screenshot")

    current_model = get_current_model()
    if current_model and _supports_vision(current_model):
        # Vision models need the data URI inline so they can actually see the
        # screenshot in their context. We return it as a comment embedded in
        # the HTML artifact so the user sees the image in both streaming (the
        # iframe srcdoc) and on reload (artifact_card looks up the content).
        return img_tag + f"\n<!-- ARTIFACT:{artifact_id} -->"
    return f"ARTIFACT:{artifact_id} screenshot captured. Use browser_navigate to continue."


_ARTIFACT_KINDS = {"html", "svg", "markdown", "mermaid"}


def _render_artifact(kind: str, content: str, title: str = "") -> str:
    """Show a diagram or HTML/SVG/markdown preview inline in chat.

    Renders in a sandboxed iframe with no access to the user's session.

    Args:
        kind: 'html' | 'svg' | 'markdown' | 'mermaid'.
        content: The full content to render.
        title: Optional short label shown above the preview.

    Returns:
        An ARTIFACT: marker string for the SSE handler to render.
    """
    from cortex.agent.artifacts import store

    if kind not in _ARTIFACT_KINDS:
        return f"Error: kind must be one of {sorted(_ARTIFACT_KINDS)}"
    if not content.strip():
        return "Error: content is required"
    artifact_id = store(kind, content, title)
    return f"ARTIFACT:{artifact_id} rendered inline in the chat for the user to see."


# ── Tool registry — metadata exported at the definition site ───────────────────

TOOLS: list[ToolSpec] = [
    ToolSpec(
        fn=_calculator, name="calculator",
        summary="Evaluate a math expression (e.g. '2 + 2', 'sqrt(144)').",
        description="Evaluate a mathematical expression. Examples: '2 + 2', 'sqrt(144)', 'pi * 5^2'.",
        guideline="Use calculator for arithmetic rather than computing by hand.",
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
        capability="http_request",
        guideline="http_request makes direct HTTP requests from the container's network, not the user's browser.",
    ),
    ToolSpec(
        fn=_workspace_list, name="workspace_list",
        summary="List files and directories in the workspace.",
        description="List files and directories in the workspace.",
    ),
    ToolSpec(
        fn=_workspace_read, name="workspace_read",
        summary="Read a file from the workspace.",
        description="Read a file from the workspace.",
        guideline="Use workspace_list / workspace_read to inspect files in the workspace.",
    ),
    ToolSpec(
        fn=_workspace_write, name="workspace_write",
        summary="Write content to a file in the workspace (ask/dangerous only).",
        description="Write content to a file in the workspace. In ask mode, each call needs the "
                    "user's approval (once, or for the rest of the session) before it runs.",
        capability="workspace_write",
        guideline="Use workspace_write to create or overwrite files in the workspace.",
    ),
    ToolSpec(
        fn=_workspace_exec, name="workspace_exec",
        summary="Run a shell command in the workspace (ask/dangerous only).",
        description="Run a shell command in the workspace. In ask mode, each call needs the user's "
                    "approval (once, or for the rest of the session) before it runs.",
        capability="workspace_exec",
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
        guideline="Use schedule_create to schedule a task for later (one-shot, interval, or cron).",
    ),
    ToolSpec(
        fn=_schedule_list, name="schedule_list",
        summary="List scheduled tasks.",
        description="List all scheduled tasks (cron jobs). Returns each task's ID, name, kind, schedule, and next-run status.",
    ),
    ToolSpec(
        fn=_schedule_remove, name="schedule_remove",
        summary="Remove a scheduled task by ID.",
        description="Remove a scheduled task by its ID. Use schedule_list first to find the ID.",
    ),
    ToolSpec(
        fn=_skill_propose, name="skill_propose",
        summary="Propose a new skill for yourself (prompt and/or code), pending human review.",
        description="Propose a new skill to extend what you can do. A skill can be a *prompt* (a "
                    "procedure/workflow you follow), *code* (tools you can call), or both. It is NOT "
                    "active until a human approves it on the /skills page — this submits it for "
                    "review, it does not make it usable yet.\n\n"
                    "Args:\n"
                    "    name: Short snake_case identifier, e.g. 'send_email_resend'.\n"
                    "    summary: One-line description (for the system prompt / tool list).\n"
                    "    description: Full description shown to you as the skill's docstring next time.\n"
                    "    prompt: Optional SKILL.md-style markdown — a procedure or workflow injected "
                    "into your system prompt when this skill applies. May start with a YAML frontmatter "
                    "block (--- ... ---) setting `permission: basic|ask|dangerous` and/or a `config:` list "
                    "of {name, default, description} — reference a config value in the body with "
                    "`$name`, filled in from that skill's current config (see skill_configure).\n"
                    "    code: Optional full Python source for skill.py. Must define a module-level "
                    "`TOOLS = [ToolSpec(...), ...]` (import ToolSpec from cortex.agent.tools) — one or "
                    "more tools, each sync or async. A tool fn may call `await _get_secret(\"NAME\")` "
                    "(imported from cortex.agent.tools) to fetch a vault secret at call time — never "
                    "hardcode a secret value. To read this skill's own config from inside a tool, call "
                    "`cortex.skills.runtime.get_config(\"name\")`. Declare what this skill needs with a "
                    "module-level REQUIRES dict: "
                    "`REQUIRES = {\"secrets\": [\"RESEND_API_KEY\"], \"config\": [{\"name\": \"from_address\", "
                    "\"default\": \"\", \"description\": \"...\"}]}`. Declare every secret you fetch — "
                    "undeclared secret access is flagged for the human reviewer. Once approved, any "
                    "declared secret not already in the vault is automatically requested from the user "
                    "(same as calling vault_request yourself).\n\n"
                    "If you're proposing a change to an existing skill (same name), it's reviewed as a "
                    "diff against the current approved version. Proposing again under a name that "
                    "already has a pending (not-yet-reviewed) proposal replaces that pending proposal, "
                    "it doesn't create a second one waiting alongside it.",
        guideline="When you need a capability you don't have, write it as a skill via skill_propose "
                  "rather than trying to fake it inline — a pure workflow/procedure can be a prompt-only "
                  "skill, a new capability needs code. After proposing, tell the user a skill is "
                  "waiting for their review.",
    ),
    ToolSpec(
        fn=_skill_withdraw, name="skill_withdraw",
        summary="Withdraw one of your own pending (not-yet-approved) skill proposals.",
        description="Remove a pending proposal you no longer want reviewed — e.g. you're replacing it "
                    "with a different approach, or it was a mistake. Only ever touches pending "
                    "proposals; there is no way to remove an already-approved skill from here (that "
                    "requires a human, via /skills' Deactivate).\n\n"
                    "Args:\n"
                    "    name: The skill's name.",
    ),
    ToolSpec(
        fn=_skill_list, name="skill_list",
        summary="List your active, pending, and recently rejected skills.",
        description="List all skills: active (currently usable), pending (awaiting human review), "
                    "and recently rejected (with the human's reason, if given). Use this to check "
                    "what you already built before proposing a duplicate, or to see why a proposal "
                    "was rejected so you can revise it.",
    ),
    ToolSpec(
        fn=_skill_configure, name="skill_configure",
        summary="Set a non-secret config value for one of your active skills.",
        description="Set a config value an active skill declared in its REQUIRES/frontmatter (e.g. a "
                    "default city, a from-address). Not a secret, so no human review is needed — takes "
                    "effect on your very next turn. Use skill_list to see what config a skill declares.\n\n"
                    "Args:\n"
                    "    name: The skill's name.\n"
                    "    key: The config option's declared name.\n"
                    "    value: The value to set.",
    ),
    ToolSpec(
        fn=_skill_read, name="skill_read",
        summary="Read the source of one of your own active skills.",
        description="Read the full source (SKILL.md and/or skill.py) of an active (approved) skill by "
                    "name. Useful for reviewing or revising your own past work before proposing an update.",
    ),
    ToolSpec(
        fn=_vault_request, name="vault_request",
        summary="Ask the user to add a secret to the vault (you can't write it yourself).",
        description="Request that the user add a named secret to the vault. You can never read or "
                    "set vault secrets yourself — this surfaces a banner in their chat UI asking them "
                    "to add it via Settings. Use this before writing a skill that needs an API key or "
                    "similar credential; wait for confirmation the secret is set before relying on it.\n\n"
                    "Args:\n"
                    "    name: The vault key name the skill will fetch, e.g. 'RESEND_API_KEY'.\n"
                    "    reason: A short, human-readable explanation of what it's for.",
        guideline="Never ask the user to paste a secret value into chat — always use vault_request so "
                  "it goes through the vault, not the conversation log.",
    ),
    ToolSpec(
        fn=_remember, name="remember",
        summary="Save a durable fact about the user or their preferences.",
        description="Remember a fact for future conversations (e.g. 'user's city is Austin, TX' or "
                    "'user prefers metric units'). Facts are shown to you in every future system "
                    "prompt. Use for durable context, not one-off task state. If you're correcting or "
                    "replacing something already remembered, use update_fact instead so it doesn't "
                    "just pile up as a second, contradictory fact.",
    ),
    ToolSpec(
        fn=_update_fact, name="update_fact",
        summary="Replace a stale remembered fact with a corrected one.",
        description="Correct a previously remembered fact that's changed or turned out wrong (e.g. "
                    "the user moved cities, finished a project you had noted as in-progress). Matches "
                    "an existing fact by a distinctive substring of its text and replaces it; if "
                    "nothing matches, remembers new_fact as a new fact instead so the correction isn't "
                    "lost. Prefer this over remember when you're correcting something already known, "
                    "so facts don't accumulate duplicates/contradictions over time.",
    ),
    ToolSpec(
        fn=_session_search, name="session_search",
        summary="Search past conversations by title or content.",
        description="Search prior chat sessions for a keyword or phrase. Returns matching session "
                    "ids, titles, and a snippet of the matching text. Use when the user references "
                    "something from an earlier conversation you don't have in this session's context.",
    ),
    ToolSpec(
        fn=_browser_open, name="browser_open",
        summary="Open a URL in the supervised browser (user can watch/take control).",
        description="Navigate the shared browser session to a URL. The browser is visible to the "
                    "user in a live panel — they can watch you drive it and take control at any time. "
                    "State (cookies, tabs, scroll position) persists across calls within this chat.",
        capability="browser",
        guideline="The browser is supervised — the user can see and take over what you do in it. "
                  "Use it (not web_search/web_fetch) for anything dynamic or JS-rendered -- "
                  "web_search/web_fetch only see static HTML and miss content that loads client-side. "
                  "This call often returns a 'timed out, but may have navigated anyway' warning on "
                  "sites that don't fire a clean page-load signal -- that's expected, not a failure; "
                  "always follow with browser_read regardless (it retries internally and is the real "
                  "readiness check, not this call). "
                  "After opening a page, dismiss cookie-consent banners and similar low-risk overlays "
                  "immediately and proactively (browser_click) before reading -- don't wait to be asked, "
                  "and don't just report that one might be covering content.",
    ),
    ToolSpec(
        fn=_browser_click, name="browser_click",
        summary="Click an element in the browser by CSS selector, XPath, or ref.",
        description="Click an element in the current browser page. `selector`: CSS selector, "
                    "XPath, or a ref from browser_read's output -- '[ref=e12]' there becomes '@e12' "
                    "here. A click that opens a new tab isn't followed automatically; use "
                    "browser_tabs/browser_switch_tab if the page looks unchanged afterward.",
        capability="browser",
        guideline="A cookie-consent banner, login wall, or other dismissible overlay blocking the "
                  "content is not a reason to give up -- click through it (browser_read's snapshot "
                  "shows its buttons/refs) before concluding a page can't be read.",
    ),
    ToolSpec(
        fn=_browser_tabs, name="browser_tabs",
        summary="List the browser's open tabs.",
        description="List open tabs (id, active, title, url). Use after a click that might have "
                    "opened a new tab, then browser_switch_tab to follow it.",
        capability="browser",
    ),
    ToolSpec(
        fn=_browser_switch_tab, name="browser_switch_tab",
        summary="Switch the browser's active tab.",
        description="Make a tab (id from browser_tabs) the active one for subsequent browser_* calls.",
        capability="browser",
    ),
    ToolSpec(
        fn=_browser_type, name="browser_type",
        summary="Type text into a browser form field by CSS selector, XPath, or ref.",
        description="Clear and fill a form field. `selector`: CSS selector, XPath, or a ref from "
                    "browser_read's output (see browser_click).\n\n"
                    "Args:\n    selector: CSS selector, XPath, or '@ref'.\n    text: Text to type.",
        capability="browser",
    ),
    ToolSpec(
        fn=_browser_read, name="browser_read",
        summary="Read the current browser page's structure, including refs for clicking/typing.",
        description="Get an accessibility-tree snapshot of the page currently open in the browser "
                    "-- text content, roles, and a 'ref=eN' identifier on each interactive element. "
                    "Pass those refs (as '@eN') directly to browser_click/browser_type to act on a "
                    "specific element -- this is the reliable way to target one row/link/button "
                    "among many on a dynamic page, rather than guessing a CSS selector.",
        capability="browser",
    ),
    ToolSpec(
        fn=_browser_screenshot, name="browser_screenshot",
        summary="Take a screenshot of the current browser page and show it inline.",
        description="Capture a screenshot of the current browser page and render it inline in chat "
                    "for the user (via render_artifact).",
        capability="browser",
    ),
    ToolSpec(
        fn=_render_artifact, name="render_artifact",
        summary="Show a diagram or HTML/SVG/markdown preview inline in chat.",
        description="Render a small visual artifact inline in the chat — a preview of an HTML file "
                    "you built, an SVG, or a markdown document. Runs in a sandboxed iframe with no "
                    "access to the user's session, so this is for showing something, not building an "
                    "app.\n\n"
                    "Args:\n"
                    "    kind: 'html' | 'svg' | 'markdown' | 'mermaid'. Mermaid is shown as a fenced "
                    "code block, not rendered as a diagram.\n"
                    "    content: The full content — for 'html', a complete document.\n"
                    "    title: Optional short label shown above the preview.",
        guideline="Use render_artifact to show the user a preview of something you built (e.g. an "
                  "HTML digest) rather than just describing it in text.",
    ),
]


# ── Discovery — delegates to tools/spec.py using the built-in TOOLS list ──────

from cortex.tools.spec import (
    get_builtin_specs as _spec_get_specs,
    get_builtin_tools as _spec_get_tools,
    tool_manifest as _spec_manifest,
)

def get_builtin_specs(mode: str = "basic") -> list[ToolSpec]:
    """Return built-in ToolSpecs available for the given mode."""
    return _spec_get_specs(TOOLS, mode)


def get_builtin_tools(mode: str = "basic") -> list:
    """Return built-in LangChain StructuredTools available for the given mode."""
    return _spec_get_tools(TOOLS, mode)


def tool_manifest(mode: str = "basic") -> list[dict]:
    """Return a serializable manifest of built-in tools for the UI/API."""
    return _spec_manifest(TOOLS, mode)