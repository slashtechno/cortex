# Cortex: agent coding guide

For AI agents only, not humans. Keep it short (well under 200 lines): principles, pillars and hard rules, with detail in `docs/`. Read directly by Claude Code, Codex and others; there is no `CLAUDE.md`.

Docs: [README](README.md) (development included), [install](docs/install.md), [architecture](docs/architecture.md), [security](docs/security.md), [operations](docs/operations.md), [gotchas](docs/gotchas.md), [reference](docs/reference.md).

Cortex is a self-hosted agent for one person: organize the inbox, edit Notion, do research, write small full-stack apps that live a week, with local or hosted models. The yardstick is "simple like Pi, safe and polished like a SaaS product". A feature or a piece of complexity earns its place by serving one of those flows; generality for its own sake does not.

The one property every change protects is that it *just works*: a dropped connection, a laptop asleep mid-run, or reloading vs. navigating back must never be something the user has to think about. Prefer the boring, durable, recoverable option over the clever one.

## Principles

- **Simple like Pi.** Reuse an existing mechanism before adding one. When a design is more complete but heavier, pick the smaller one and name the trade-off. A new table, tool, setting or prompt paragraph is a last resort.
- **Modular and componentized.** One folder per job in `core/src/`, ports and adapters, a file you cannot summarize in one sentence gets split. The same logic or markup in two places becomes one helper or component (`shared/src/`, `web/src/lib/`, `web/src/components/`); check for one first.
- **Libraries over hand-rolled code.** Anything with edge cases (parsing, escaping, headers, slugs, byte formatting, atomic writes, math) uses a maintained library, pinned exactly. Size only matters if egregious.
- **Safe and polished like a SaaS.** Fully responsive (390 px up), lucide icons never emoji, shared UI primitives, every error visible and input kept. Fix the root cause: never call a failing test pre-existing or environmental before finding why.
- **No invisible limits.** A limit the user can run into is a setting in Settings, Limits with a recommended value; a fixed constant is only for what the user never meets (a page size, a timer that frees resources) and is named with its reason.
- **Finish the scope.** Small adjacent work belongs in the current change; defer only what is large and orthogonal.
- **Comments are one terse line** explaining a non-obvious why, never history or a restatement of the code.
- **Never personify the agent**, in prompts or UI copy: no "You are...", no first person, no avatar.

## Pillars

- **One store, one log.** Every durable thing is a row in `cortex.db` cascading from one `home` row. Every change to a task is an event in its log, and every reason it runs is an input appended through `tasks.submit`. One reducer (`shared/src/view.ts`) folds the log for the snapshot, the live stream and the web app, so they cannot disagree. SQL lives only in `core/src/store/`.
- **Ports at the edges.** Models, the reviewer, the box, connections, web, browser, push, skills and Tailscale are interfaces in `core/src/ports/`, so each can be swapped and faked in tests; `core/src/main.ts` is the only file that imports adapters. `core/test/boundaries.test.ts` enforces the module map.
- **Durable runs.** A laptop sleeps and core restarts mid-run, so a run is claimed by boot id; a restart takes over orphans. `tool.started` precedes every effect; a cut-off call reruns only with `replay: "safe"`, otherwise it is "may have run". A parked approval holds nothing in memory.
- **One box.** Files and commands live in the box container, reached through the `Box` port. Core never mounts the workspace and there is no Docker socket. The box holds only the workspace, so its network can stay open: a hijacked command finds nothing else to take.
- **Approvals are Strict or Auto, per task.** Strict asks before every command, file change, connection write, message to another task and browser step that may change a site: a guarantee. Auto goes through rules, the read-only command reader, connection annotations and the reviewer (an Ollama decision model such as `tev1` or `clef`, local or on Ollama Cloud; a chat model's bare yes or no missed too many dangerous calls on small models): a filter, not a boundary; any failure asks. Notes, skills, schedules and sending mail always ask, except a one-off follow-up in the agent's own task. Unattended runs stage.
- **Secrets stay in core.** Provider keys and connection tokens never reach the box. A shell secret reaches a command only when the `bash` call names it, and each use is recorded. There is no scrubber, so never claim output is redacted.
- **The browser is in core, behind a proxy.** In the box, any command could read its sign-ins or drive it over CDP, around the `browser` gate. Core can reach the box, Ollama and the host's networks, and opening or reading a page never asks, so Chromium reaches the network only through `adapters/browser/egressProxy.ts`, which connects to checked public addresses only, like `web_fetch`.
- **Proactivity is visible rows.** Schedules ("Scheduled" in the UI) are rows: a follow-up runs in its own task, a routine runs in a new task whose reply is posted to Home, a watch posts its matches to Home or runs on them. No model reads Home or runs in it, so a run sees only its own task, never every watch's untrusted content at once. No text reaches a prompt prefix without a user tap.
- **A small, stable system prompt** (`core/src/loop/context.ts`), so the prefix stays byte-stable and local servers reuse their cache; changed notes or skills reach a running task after the conversation, never by rewriting the prefix. Capabilities are described by tool descriptions; a capability that wants a paragraph is the sign to find a smaller version.

## Patterns

**Adding a built-in tool**: one file in `core/src/tools/` with `defineTool` (`name`, `description`, `schema`, `gate`, `run`), added to `builtinTools()` in `core/src/tools/index.ts`. `gate` returns what the gate weighs (`shell`, `write`, `always`, `browser`, `connection`) or null for a read. Update the tool list in `core/test/tasks.test.ts` and run `bun run docs:gen`.

**Adding a port**: an interface in `core/src/ports/`, an adapter in `core/src/adapters/<name>/`, a fake in `core/src/adapters/fake/`, wiring in `wire.ts` and `main.ts`, and an entry in the boundaries test.

**Schema changes**: a new dbmate migration in `core/src/store/migrations/`; never edit an applied one. The schema test checks cascades.

**Environment variables**: describe each new one in `scripts/reference.ts`; `docs:check` fails otherwise.

## UI copy: no self-justification

UI text and the user guides (`install`, `operations`, the README) state what a thing is or does, never why it was designed that way. Cut any sentence that defends a choice against a hypothetical objection. Rules for maintainers (this file, `architecture`, `security`, `gotchas`) are the opposite: each carries its reason in one clause, so it can be judged when it gets in the way. A hint is one short line (about 12 words); prefer a clearer label, and put long explanations in `docs/`. Never point a user at source. Before writing copy that describes behavior (what asks, what auto-runs, what fails closed), read the function it describes; a wrong claim here misleads someone deciding how far to trust the system unattended.

## Thoroughness: fix the pattern, not the named instances

When a user points out a problem on N things, check every other instance of that pattern in the same scope before calling it done. Named instances are examples.

## Commands

`bun install` and `bun run dev` start everything on `.dev/data`; open core at `localhost:8792`, which proxies Vite. `bun test` from the root runs every test offline. `bun run check` runs Biome (lint and formatting), typecheck and the docs check; `bun run format` writes formatting; `bun run docs:gen` rewrites `docs/reference.md`. `docker compose -p <name> up --build --wait` builds and runs the images.

## Boundaries

- **Ask first:** redeploying the live stack (compose project `cortex` from this checkout, `localhost:8791`, the user's real daily agent), any commit or push the task did not ask for, a new dependency, a destructive data or volume operation.
- **Never:** `docker exec` into the live containers (use a throwaway container on the volume while the stack is stopped); a compose command without an explicit `-p` for a test stack; attribution lines in commits or PRs; a pinned-version bypass (`--minimum-release-age=0`) for any package except `ai`; claiming output is redacted.

## Gotchas

See [docs/gotchas.md](docs/gotchas.md) before touching the store, the loop, the gate, the box, the browser, Docker files, dependencies or tests.
