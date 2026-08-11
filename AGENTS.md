# Cortex — Agent Coding Guide

For user docs see README.md; for operations see OPERATIONS.md; for system design see ARCHITECTURE.md; for writing skills see EXTENDING.md.

Cortex's target use case spans from quick asks (morning news) to long unattended runs (a skill that sorts email) to building out small full-size apps — so the one property every change here should protect is that it *just works*: a dropped wifi connection, a laptop going to sleep mid-run, or reloading vs. navigating back into a session should never be something the user has to think about or work around. When touching run state, streaming, or session lifecycle, prefer the boring, durable, recoverable option over the clever one. See "Resilience" below for the concrete mechanisms.

**North star:** OpenClaw's capability breadth, delivered with Pi's minimal-prompting simplicity, on top of Cortex's own structural security/permission model (kernel/sandbox/cortex process isolation, the vault the agent's shell can't reach, human-approval-gated skills — see ARCHITECTURE.md's "Trust boundary" section). Concretely: a new capability earns its place by fitting the existing tool-tier/mode system and reusing what's already there (a basic-tier read, message content instead of a new tool, an existing container boundary) rather than by adding a new kind of trust, a new always-on prompt block, or a softer/convention-level guarantee ("don't install untrusted plugins," "sandboxing off by default"). If a feature can only be added by weakening the process isolation or growing the system prompt, that's a sign to find a smaller version of it, not to ship the big one.

## Patterns

**Adding a built-in tool:** write a plain function in `agent/tools.py`, add a `ToolSpec` entry, rebuild.

**Skill anatomy:** a directory with `skill.py` (tools), `SKILL.md` (guidance), or both.

**Skill tools** — `skill.py`:
```python
from cortex.agent.tools import ToolSpec
TOOLS = [
    ToolSpec(fn=_my_tool, name="my_tool",
             summary="One-liner.", description="Args: arg (type): desc",
             capability=None)
]
```
`fn`, `name`, `summary`, `description` required. `capability` (`None` | a bucket name string) defaults to `None`. `None` means safe -- available in every mode, no approval needed. A string means unsafe -- unavailable in basic mode, gated per-call behind that approval bucket in ask mode (see `cortex.tools.spec`'s module docstring), ungated in dangerous mode. Use `async def` for I/O.

**Skill guidance** — `SKILL.md`: plain markdown injected into the system prompt. Declare config in YAML frontmatter; read with `get_config("key")` (the calling skill's own name is resolved automatically via contextvar, not passed in — see `cortex.skills.runtime`).

**Secrets in skills:** declare in `REQUIRES = {"secrets": ["KEY"]}` and fetch at call time with `await _get_secret("KEY")` (`from cortex.agent.tools import _get_secret`). Never store secrets in variables, files, or skill code.

**Circular import guard:** `agent/__init__` imports `skills/registry` lazily inside `_process_message` — not at module scope.

**Per-session model:** `set_session_model()`, not `save_config()`. The picker pins to that session only.

**Task ledger:** `record_task()` is for autonomous runs only (background, scheduled, heartbeat). Ordinary chat does NOT write to it.

## Conversation Model — Multi-day, Interruptible Sessions

Cortex is optimized for long, multi-day autonomous workloads. The conversation model is **not** a simple human-agent-human-agent turn-taking pattern. Both parties can interrupt each other and wait:

```
human-agent-human-agent<couple hours>-agent-agent-human-human-human-agent-agent
```

A message sent mid-run redirects the agent in place — it responds to the new input from where it was, no separate message card, no blocking. And however the run gets there — a redirect, a dropped connection, the user's laptop sleeping — it must always be interruptible: Stop should work immediately, from any point in a run, not just between tool calls. Mechanics for both live in ARCHITECTURE.md's "Agent" section.

## Resilience — the product principle

A dropped connection, a page reload, or the machine sleeping mid-run must never leave a session stuck looking "in progress" forever with no way to tell what happened, and must never require the user to notice or work around it. The same rule applies sideways, not just across time: what a live SSE update shows and what a plain page reload shows must be the *same* state rendered two ways, never two different truths. When a design choice trades simplicity for this consistency, take the consistency — it's the property that makes the difference between "an agent" and something people actually trust with real tasks. See ARCHITECTURE.md for how this is implemented today.

## UI copy — no self-justification

User-facing text states what a thing is or does, never why it was designed that way. "Config surfaces you'll touch occasionally, not every day — kept out of the main nav on purpose" is the wrong shape: no polished product (Notion, Linear) explains or defends its own IA/design decisions to the end user in the UI itself — that reasoning belongs in a code comment or commit message, not a `<p>` tag. If a sentence sounds like it's defending a choice against a hypothetical objection, cut the justification and keep only the fact, or cut the sentence entirely.

Also never point a user at source: "see cortex.classifier.classify's docstring" is dev-only language that leaked into a `<p>` tag no user will ever read the way it was written for. If the explanation is worth giving, give it in plain language inline; don't cite where the real explanation lives.

Before writing *any* UI copy that describes behavior (what auto-runs, what needs approval, what fails open vs. closed), read the function it describes — don't restate a docstring's phrasing from memory or adapt nearby prose without checking it against the actual code path. "It never auto-approves on its own, only flags for your review" was written this way and was backwards: `_risky()` in `tools/spec.py` (was `risk_check()` at the time of the original bug; renamed since) returns `(False, "")` (lets the call through with zero human involvement) for anything the classifier does *not* flag — auto-letting-through the unflagged majority is the entire point (fewer interruptions, not more). Getting this specific kind of claim wrong is worse than a typo: a user reads it to decide how much to trust the system unattended.

## Thoroughness — fix the pattern, not the named instances

When a user points out a problem on N specific things (e.g. "Risk Classifier and Model are too narrow"), check every other instance of that same pattern in the same scope before calling it done — don't stop at the ones named. Defaults and Password had the identical width bug as Model and Classifier; only fixing the two examples the user happened to name and leaving the other two in the exact same broken state is not a partial fix, it's the same bug reported back a turn later. The instances named in feedback are *examples* pointing at a pattern, not an exhaustive spec — treat them that way, or the user ends up doing the QA pass that should have been done before calling a fix complete.

## Gotchas

- SSE data must not contain raw newlines — flatten HTML with `.replace("\n", "")`.
- The SSE `"done"` event's payload carries its own `role` (`"assistant"` or `"error"`) — don't hardcode a role when rendering it live, or a stopped/failed run will render differently live than it does after a reload.
- `functools.wraps` required when wrapping skill tool functions — or `_build_tool()` loses the signature and every call fails.
- Every `ToolSpec` required field must be validated in `_validate_skill_py()` at proposal time.
- Timestamps are ISO 8601 strings, not epoch floats — `relative_time()` silently misrenders epochs.
- CLI subprocess args need `--` + a leading-dash check to prevent flag injection.
- WebSocket routes need their own `Origin` vs `Host` check (see `routes/browser.py`).
- `active/` is read-only from `cortex` — writing happens in `kernel_service.skills_admin`.
- `get_skill_guidance()` is deliberately not cached — must reflect live config edits on the next turn.
- Artifact `srcdoc` uses `&#10;` not literal `\n` — SSE flattens newlines before sending.
- `$var` placeholders in SKILL.md use `string.Template`, not `str.format` — literal `{`/`}` in guidance text would break.
- Chat page markup lives in exactly one place, `_chat_shell_html()` in `web/routes/chat/partials.py` — don't hand-copy chat-header/input markup into a new route; that's exactly how the stop button previously went missing on new chats.
- Run-state/streaming code (`runstate.py`, `_drain_astream_events`) must stay cancellable — see ARCHITECTURE.md before touching it.
- `cortex.classifier`'s `_SYSTEM_PROMPT` is the one shared bar for `tools.spec._risky()` across every mode and capability (`workspace_exec`, `workspace_write`, `http_request`, real-browser) — there's deliberately no per-capability or per-mode variant. Keep the flag criteria narrow to real-world-irreversible-on-the-user's-behalf (money, real communications, real account security, binding contracts, exfiltrating real private data, or any of those via a real/CDP browser session) — routine sandboxed activity (installs, builds, file writes, arbitrary shell, HTTP calls that aren't the user's own real accounts) must stay unflagged even though it's technically irreversible, or the gate degrades into noise nobody reads. Test bar: a user should react to a flag with "glad that paused," never "I wish I could turn this off."
