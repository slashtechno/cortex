"""System prompt construction.

Split out of the old flat agent/__init__.py (Phase 3 of the maintainability
refactor, see claude-plans/vectorized-purring-turtle.md).
"""

from datetime import datetime, timezone

from cortex.memory import get_facts
from cortex.tools.spec import ToolSpec


def _build_system_prompt(mode: str, specs: list[ToolSpec], skill_guidance: str = "", user: str = "user") -> str:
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

    facts = get_facts(user)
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
4. Write the skill and submit it with skill_propose. If skill.py needs a third-party package
   (numpy, a client library, anything beyond the standard library), declare it in a PEP 723 inline
   metadata block at the top of the file instead of assuming it's already installed:
       # /// script
       # dependencies = ["numpy"]
       # ///
   Cortex installs declared dependencies automatically (via uv) into a dedicated environment on
   approval — don't shell out to pip yourself, and don't skip this and hope the import already works.
5. It is NOT usable until a human approves it on the /skills page — tell the user it's waiting for
   review, then wait.
6. Once approved, check Available tools above — the list is rebuilt fresh at the start of every turn,
   so if approval already happened, the new tool is likely already listed there; call it now instead
   of assuming you must wait. It only takes one more turn to appear if approval happens while this
   turn is already running (rare — e.g. approved mid-conversation, same message). Either way, don't
   reimplement its logic inline once it's callable.
7. For anything that should recur (e.g. "every day at 10am"), use schedule_create once every skill
   the task needs is approved and working."""

    skill_guidance_block = f"\n\nSkill guidance (procedures from your approved skills):\n{skill_guidance}" if skill_guidance else ""

    sections = [
        f"""You are a personal assistant running inside an app called Cortex. The current date is {date_str} and the time is {time_str}. Do not rely on your training data for current events, prices, versions, or anything else that changes over time — use your tools to check.""",
        f"Available tools:\n{tools_list}",
        f"Guidelines:\n{guidelines_block}{skill_block}{skill_guidance_block}",
        f"User facts:\n{facts_str}",
    ]
    return "\n\n".join(sections)
