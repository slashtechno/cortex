# Cortex: agent coding guide

For AI agents only, not humans. Keep it short: pillars and hard rules, with detail in `docs/`.

Docs: [README](README.md), [architecture](docs/architecture.md), [operations](docs/operations.md), [writing skills](docs/extending.md), [gotchas](docs/gotchas.md), [conventions](docs/conventions.md), [open work](docs/roadmap.md).

Cortex is meant to sit at the intersection of the life-automation reach of tools like
OpenClaw, the simplicity of Pi, and the polish/thought-out safety of a SaaS product.
Concretely, day to day it should be able to: organize the user's inbox, make
modifications to their Notion, do research, and write small full-stack apps needed for
something short-lived (e.g. a week). That's the yardstick for scope decisions — a
feature or a piece of complexity earns its place by serving one of those flows under
that "simple like Pi, safe/polished like SaaS" framing, not by chasing generality for
its own sake. This spans from quick asks to long unattended runs (a skill that sorts
email is the standing example) to building out small full-stack apps — so the one
property every change here should protect is that it *just works*: a dropped wifi
connection, a laptop going to sleep mid-run, or reloading vs. navigating back into a
session should never be something the user has to think about or work around. When
touching run state, streaming, or session lifecycle, prefer the boring, durable,
recoverable option over the clever one — the event log is the mechanism, see
docs/architecture.md's "Storage" and "Agent loop" sections.

**North star:** broad capability, delivered with a small, stable, user-visible system prompt — no per-feature prompt blocks — on top of Cortex's own structural security/permission model (the `app`/`exec` process split, the vault the agent's shell can't reach, human-approval-gated skills — see docs/architecture.md's "Containers" and "Permissions" sections). Concretely: a new capability earns its place by fitting the existing capability-bucket/mode system and reusing what's already there (a `capability: null` read, message content instead of a new tool, an existing container boundary) rather than by adding a new kind of trust, a new always-on prompt block, or a softer/convention-level guarantee. The one system prompt (`run/systemPrompt.ts`) covers identity, the user, trust tiers, Memory, and connected services — a feature that wants its own paragraph appended to it on top of that is the sign to find a smaller version, not to grow it further. Core also stays deliberately minimal — the agent grows its own capability via skills (see docs/extending.md) rather than everything shipping built-in.

## Patterns

**Adding a built-in tool**: write a `ToolDef` (`app/src/run/toolDef.ts`'s interface — `name`, `description`, `inputSchema`, `capability`, `execute`) and register it wherever tools are gathered for a run.

**Skill anatomy**: a directory under `data/skills-proposed/<name>/`, `index.ts` exporting `TOOLS` (and `REQUIRES.secrets` if needed) — see docs/extending.md's "Anatomy" and "`index.ts`" sections for the shape and a worked example. Every tool declares `trust: "sandboxed" | "egress"` — "sandboxed" means its effects stay inside the session's own disposable sandbox (or app-local storage, with nothing leaving the machine), always available, never gated; "egress" means it crosses the sandbox's network boundary with a real-world effect, classified per call on destination+payload. Vault-secret access isn't a third trust value: it's gated once at skill-approval time (`skills.dir_hash`), independent of a tool's trust tier. See docs/architecture.md's "Permissions" section for the exact pipeline.

**Secrets in skills**: declare in `REQUIRES = { secrets: ["KEY"] }`, fetch at call time via `getSecret("KEY")` — denied if the name wasn't declared, even if it exists in the vault (see docs/extending.md). Never store a secret value in a variable that outlives the call, a file, or return it in a tool's result — results become durable `tool.result` events. `getSecret()`/`getOptionalSecret()` append a `secret.used` audit event on every successful resolution, and `appendEvent()` itself scrubs every vault value out of durable payloads before insert, so an accidental `return { debug: config }` lands redacted rather than leaked. `REQUIRES.hosts` declares (but doesn't enforce) which hosts a skill talks to, shown on its review card alongside static red flags.

**Per-session model/provider**: `PATCH /api/sessions/:id/settings`, not a global config write — only permitted while the session is `IDLE` or `FINISHED` (`app/src/db/sessions.ts`'s `updateSessionSettings`). Picking a model in one conversation never affects another.

**Task/run distinction**: `sessions.trigger` (`chat | scheduled | heartbeat`) tags *why* a run started, not *how* — see docs/architecture.md's "Agent loop" for why `startRun()` is the one entrypoint for all three.

## Conversation model — multi-day, interruptible sessions

Cortex is optimized for long, multi-day autonomous workloads. The conversation model is **not** a simple human-agent-human-agent turn-taking pattern. Both parties can interrupt each other and wait:

```
human-agent-human-agent<couple hours>-agent-agent-human-human-human-agent-agent
```

A message sent mid-run redirects the agent in place — it responds to the new input from where it was, no separate message card, no blocking (see docs/architecture.md's "Steering"). And however the run gets there — a redirect, a dropped connection, the user's laptop sleeping — it must always be interruptible: Stop should work immediately, from any point in a run, not just between tool calls (see "Stopping").

## Resilience — the product principle

A dropped connection, a page reload, or the machine sleeping mid-run must never leave a session stuck looking "in progress" forever with no way to tell what happened, and must never require the user to notice or work around it. The same rule applies sideways, not just across time: what a live SSE update shows and what a plain page reload shows must be the *same* state rendered two ways, never two different truths. When a design choice trades simplicity for this consistency, take the consistency — it's the property that makes the difference between "an agent" and something people actually trust with real tasks. See docs/architecture.md's "Storage" section for how this is implemented today (event-sourcing + reconcile-on-reconnect).

## UI copy — no self-justification

User-facing text states what a thing is or does, never why it was designed that way. If a sentence sounds like it's defending a choice against a hypothetical objection, cut the justification and keep only the fact, or cut the sentence entirely.

Also never point a user at source ("see checkPermission's implementation" is dev-only language). If the explanation is worth giving, give it in plain language inline; don't cite where the real explanation lives.

Before writing *any* UI copy that describes behavior (what auto-runs, what needs approval, what fails open vs. closed), read the function it describes — don't restate a comment's phrasing from memory or adapt nearby prose without checking it against the actual code path. Getting this specific kind of claim wrong is worse than a typo: a user reads it to decide how much to trust the system unattended.

## Thoroughness — fix the pattern, not the named instances

When a user points out a problem on N specific things, check every other instance of that same pattern in the same scope before calling it done — don't stop at the ones named. The instances named in feedback are *examples* pointing at a pattern, not an exhaustive spec — treat them that way, or the user ends up doing the QA pass that should have been done before calling a fix complete.

## Gotchas

See [docs/gotchas.md](docs/gotchas.md) before touching run state, permissions, the system prompt, tool results, Docker mounts, auth or tests that mock modules.
