# Cortex: agent coding guide

For AI agents only, not humans. Keep it short (well under 200 lines): principles, pillars and hard rules, with detail in `docs/`. Read directly by Claude Code, Codex and others; there is no `CLAUDE.md`.

Docs: [README](README.md), [architecture](docs/architecture.md), [operations](docs/operations.md), [extending](docs/extending.md), [gotchas](docs/gotchas.md), [conventions](docs/conventions.md), [open work](docs/roadmap.md).

Cortex is an always-on agent for one person: organize the inbox, edit Notion, do research, write small full-stack apps that live a week, with local or hosted models. The yardstick is "simple like Pi, safe and polished like a SaaS product". A feature or a piece of complexity earns its place by serving one of those flows; generality for its own sake does not.

The one property every change protects is that it *just works*: a dropped connection, a laptop asleep mid-run, or reloading vs. navigating back must never be something the user has to think about. Prefer the boring, durable, recoverable option over the clever one.

## Principles

How to build, for every change. Mechanical rules live in [conventions](docs/conventions.md).

- **Simple like Pi.** Reuse an existing mechanism before adding one. When a design is more complete but heavier, pick the smaller one and name the trade-off. A new tool, setting or prompt paragraph is a last resort.
- **Modular and componentized.** Code mirrors responsibilities: ports and adapters, one module per job, a file you cannot summarize in one sentence gets split. The same logic or markup in two places becomes one helper or component (`app/src/lib/`, `web/app/lib/`, `web/app/components/`); check for one first.
- **Libraries over hand-rolled code.** Anything with edge cases (parsing, escaping, headers, slugs, byte formatting, atomic writes, math) uses a maintained library, pinned exactly. Size only matters if egregious.
- **Safe and polished like a SaaS.** Fully responsive (390 px up), lucide icons never emoji, shared UI primitives, every error visible and input kept. Fix the root cause: never call a failing test pre-existing or environmental before finding why, and never skip a fix by blaming the baseline.
- **Finish the scope.** Small adjacent work belongs in the current change; defer only what is large and orthogonal.
- **Comments are one terse line** explaining a non-obvious why, never history or a restatement of the code.

## Pillars

- **One run store, behind a port.** Pi Durable runs inside `app` and owns all run state (`data/runs.db`): messages, tool calls, approvals, usage. `app/src/runtime/port.ts` is the only thing the rest of Cortex knows about the runtime; only `runtime/piDurable/` imports its packages (a test enforces it). Cortex owns `ChatView` (`shared/src/chatView.ts`), which live updates and reloads both deliver, so they cannot disagree. No second event log; `cortex.db` is an index and a cache.
- **Resilience is the durable run store plus auto-resume.** `runtime.start()` registers models then resumes unfinished work. A run that ended unanswered shows as ERROR with Resume. Chats can be archived or deleted; a delete removes everything the chat owns.
- **One box.** Files and commands live in one persistent container reached through the box port (`app/src/box/`). `app` never mounts the workspace and there is no Docker socket. Network from the box is open; what limits a hijacked agent is that the box holds only the workspace.
- **Approvals are strict or auto, per chat.** Strict asks before every shell command and connection write: a guarantee. Auto lets a decision model (AI SDK `experimental_decide` over Ollama System One) choose: not a boundary, and any failure or over-long call asks. The gate runs inside tool execution (a hook cannot write state): block, record a pending approval, card, follow-up retry. Unattended runs deny and may `report_blocked`.
- **Secrets are app-only or shell secrets.** App-only (model keys, connection tokens) never reach the box. Shell secrets have a per-secret switch (off by default); `bash` names them per call (`secrets: [...]`) and only those are passed as that command's env; each use is recorded. There is no scrubber, so never claim output is redacted.
- **Skills are files** in `/workspace/skills`; the agent writes them with its normal tools. **Memory is rows** (user-wide or per project), changed by the gated `remember` and `forget` tools. Connections (MCP) are one `mcp__<service>__<tool>` tool per tool, deferred behind `tool_search` for large services, with a per-tool allow, ask or deny policy.
- **Projects** group chats under `/workspace/projects/<slug>/` with `shared/` and per-chat folders; moves are renames while the chat is not running, followed by a system note.
- **A small, stable system prompt** (`runtime/systemPrompt.ts`). A capability that wants its own paragraph is the sign to find a smaller version: a file, a tool result, an existing mechanism.

## Patterns

**Adding a built-in tool**: a `ToolSpec` (`app/src/runtime/toolSpec.ts`: `name`, `description`, `schema`, `gate`, `run`) registered in `builtinTools()` in `app/src/runtime/index.ts`. Declare `replay: "safe"` only if a rerun after a crash is harmless. `gate` returns what the approval policy should see, or null. Wrap a rarely used tool in `forSmallModelsOnDemand` so small models find it with `tool_search`, and update `app/test/runtime/toolOffering.test.ts`.

**Per-chat model and mode**: `PATCH /api/sessions/:id/settings`. The mode may change at any time; the model only while the chat is not running.

**Runs**: `sessions.trigger` (`chat | scheduled | heartbeat`) says why a run started. Scheduled and heartbeat runs are unattended and go through `runtime.submit` like chat (`sessions/service.ts`).

## UI copy: no self-justification

User-facing text states what a thing is or does, never why it was designed that way. Cut any sentence that defends a choice against a hypothetical objection. Never point a user at source. Before writing copy that describes behavior (what asks, what auto-runs, what fails closed), read the function it describes; a wrong claim here misleads someone deciding how far to trust the system unattended.

## Thoroughness: fix the pattern, not the named instances

When a user points out a problem on N things, check every other instance of that pattern in the same scope before calling it done. Named instances are examples.

## Commands

`bun test` from the repo root runs everything (`bun run test:offline` skips live-model tests). `bun run docs:check` fails when generated reference docs are stale; `bun run docs:gen` rewrites them. Typecheck `web/` with `bun run typecheck` there and `app/` with `bunx tsc --noEmit` there. Scratch scripts that touch config set `CORTEX_CONFIG_OVERRIDE_PATH` first.

## Boundaries

- **Ask first:** redeploying the live stack (`localhost:8791` is the user's real daily agent), any commit or push the task did not ask for, a new dependency, a destructive data or volume operation.
- **Never:** `docker exec` into the live container (use a throwaway container on the volume while the box is stopped); attribution lines in commits or PRs; a pinned-version bypass (`--minimum-release-age=0`) for any package except Pi Durable, pi-ai, chord and `ai`; claiming output is redacted.

## Gotchas

See [docs/gotchas.md](docs/gotchas.md) before touching the run store, approvals, the box, the vault, the system prompt, Docker files, dependencies or tests.
