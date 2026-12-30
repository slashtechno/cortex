# Cortex: agent coding guide

For AI agents only, not humans. Keep it short (well under 200 lines): principles, pillars and hard rules, with detail in `docs/`. Read directly by Claude Code, Codex and others; there is no `CLAUDE.md`.

Docs: [README](README.md), [development](docs/development.md), [install](docs/install.md), [architecture](docs/architecture.md), [security](docs/security.md), [operations](docs/operations.md), [gotchas](docs/gotchas.md), [reference](docs/reference.md), [roadmap](ROADMAP.md).

Cortex is a self-hosted agent for one person: organize the inbox, edit Notion, do research, write small full-stack apps that run until stopped, with local or hosted models. The yardstick is "simple like Pi, safe and polished like a SaaS product". A feature or a piece of complexity earns its place by serving one of those flows; generality for its own sake does not.

The one property every change protects is that it *just works*: a dropped connection, a laptop asleep mid-run, or reloading vs. navigating back must never be something the user has to think about. Prefer the boring, durable, recoverable option over the clever one.

## Principles

- **Simple like Pi.** Reuse an existing mechanism before adding one. When a design is more complete but heavier, pick the smaller one and name the trade-off. A new table, tool, setting or prompt paragraph is a last resort.
- **Modular and componentized.** One folder per job in `core/src/`, ports and adapters, a file you cannot summarize in one sentence gets split. The same logic or markup in two places becomes one helper or component (`shared/src/`, `web/src/lib/`, `web/src/components/`); check for one first.
- **Libraries over hand-rolled code.** Anything with edge cases (parsing, escaping, headers, slugs, byte formatting, atomic writes, math) uses a maintained library, pinned exactly. Size only matters if egregious.
- **Safe and polished like a SaaS.** Fully responsive (390 px up), lucide icons never emoji, shared UI primitives, every error visible and input kept. Fix the root cause: never call a failing test pre-existing or environmental before finding why.
- **No invisible limits.** A limit the user can run into is a setting in Settings, Limits with a recommended value; a fixed constant is only for what the user never meets (a page size, a timer that frees resources) and is named with its reason. A limit that can be turned off is off at 0, never -1; one where 0 would mean something else has no off value. Another program's own values (Ollama's `keep_alive`) stay as that program defines them.
- **Precedent is not a reason.** Code, comments and docs, this file too, say what was decided, not that it was right. Before copying or extending a design, name the fact that still requires it. If none does, take the simpler design and delete the comment that defended the old one.
- **Finish the scope.** Small adjacent work belongs in the current change; defer only what is large and orthogonal.
- **Planned work lives only in `ROADMAP.md`**, under the rules and size caps at its top. Delete an item in the commit that ships it.
- **Derive, don't store.** A view that can be computed from rows (a list, a count, a label) is computed where it is shown, never kept as a second copy that can drift.
- **Comments are one terse line** explaining a non-obvious why, never history or a restatement of the code.
- **Few tests, each for a named bug.** Never pin constants, wording or class names. When behavior changes, edit or delete its tests; never weaken one just to make it pass.
- **Never personify the agent**, in prompts or UI copy: no "You are...", no first person, no avatar.

## Pillars

- **One store, one log.** Every durable thing is a row in `cortex.db` cascading from one `home` row, except files and kept skills, which are folders. Every change to a task is an event in its log, and every reason it runs is an input appended through `core/src/tasks/` (`submit` for a message, `notify` for the rest; only an edited message is put back by the runner). One reducer (`shared/src/view.ts`) folds the log for the snapshot, the live stream and the web app, so they cannot disagree. SQL lives only in `core/src/store/`.
- **Ports at the edges.** Models, the reviewer, the box, connections, web, browser, push, skills and Tailscale are interfaces in `core/src/ports/`, so each can be swapped and faked in tests; `core/src/main.ts` is the only file that imports adapters. `core/test/boundaries.test.ts` enforces the module map.
- **Durable runs.** A laptop sleeps and core restarts mid-run, so a start goes on with every unfinished run; the database lock means no other process can be driving one. `tool.started` precedes every effect; a cut-off call reruns only with `replay: "safe"`, otherwise it is "may have run". A parked approval holds nothing in memory.
- **One box.** Files and commands live in the box container, reached through the `Box` port. Core never mounts the workspace and there is no Docker socket. The box holds the workspace and running commands' environment variables, never keys or sign-ins, so its network can stay open: a hijacked command finds little else to take.
- **Approvals are Strict or Auto, per task.** Strict asks before every command, file change, connection write, message to another task, change to an app, change to a kept memory or schedule, and browser step that may change a site: a guarantee. Auto goes through rules, the read-only command reader, connection annotations and a reviewer decision model (a chat model's bare yes or no missed too many dangerous calls on small models): a filter, not a boundary; any failure asks. What the agent saves (a memory, a skill, a schedule) is a suggestion in every mode that does nothing until the user keeps or starts it, so a run never waits on it and an injection cannot plant a new one, though in Auto it could change a started schedule past the reviewer; a one-off follow-up in its own task starts at once. Forgetting a memory, deleting another task's app and changing or deleting a schedule go to the reviewer in Auto, except a task's own follow-up or unstarted suggestion, which runs: always asking meant a second tap for what the user had just asked. A connection tool says beside its definition what Auto does with it (`inAuto`), and the user can set any to Allow, sending mail too. A schedule's runs work in the mode of the task they continue, or in the schedule's own when each starts a new task; what would ask waits for the user.
- **Secrets stay in core.** Provider keys and connection tokens never reach the box. An environment variable goes to every command in its projects and the agent is told its name; all commands share one user and container, so another task can read a running one's: never claim otherwise, or that output is redacted.
- **The browser is in core, behind a proxy.** In the box, any command could read its sign-ins or drive it over CDP, around the `browser` gate. Core's loopback and container network hold the browsers' controls and the box daemon, so Chromium reaches the network only through `net/egressProxy.ts`, which refuses those and cloud metadata, like `web_fetch`. The local network is open to both without asking, in Strict too: a choice for reach over a prompt.
- **The user's own browser is allowed a site at a time.** Page contents steer the model, so the boundary is the exact host, kept and checked in the extension, which holds a page before it leaves: it stores the list, and only the user adds to it, in its popup or by putting a tab in Cortex's group, because an approval core recorded is one a compromised core could forge. Core only asks. The user picks the browser per task and the model never does, or a page could talk a task into it. The first use of a site asks in every mode; on an allowed site Auto runs reading, typing and links, since a prompt for each would be approved unread. Approvals name the element as the page does, never as the model does. `link/` knows nothing of browsers, so another device can reuse it.
- **Proactivity is ordinary tasks.** A schedule is a row the user can see, pause and delete. Its runs continue the task it was set in, which is what "every morning, check this" means to a user and a model, or start a new task each time when the user or the call says so; either way every run is in the task lists, never a hidden kind. Home is derived from tasks, and shows a result only until the user has seen it. A run sees only its own task, never every schedule's untrusted content at once. No text a task wrote reaches a prompt prefix without a user tap.
- **A small, stable system prompt** (`core/src/loop/context.ts`), so the prefix stays byte-stable and local servers reuse their cache; changed memories or skills reach a running task after the conversation, never by rewriting the prefix. Capabilities are described by tool descriptions, each fact once: what a field does on that field, what a call needs beforehand on the tool, what to do next in its result; a capability that wants a paragraph is the sign to find a smaller version.
- **No theatre.** Guard the resource, not one of the tools that reach it: a check with another way around it is code that only looks like safety. Enforce it in one place or say plainly what is not stopped.

## UI copy: no self-justification

UI text and the user guides (`install`, `operations`, the README) state what a thing is or does, never why it was designed that way. Cut any sentence that defends a choice against a hypothetical objection. Rules for maintainers (this file, `architecture`, `security`, `gotchas`) are the opposite: each carries its reason in one clause, so it can be judged when it gets in the way. A hint is one short line (about 12 words); prefer a clearer label, and put long explanations in `docs/`. Never point a user at source. Before writing copy that describes behavior (what asks, what auto-runs, what fails closed), read the function it describes; a wrong claim here misleads someone deciding how far to trust the system unattended.

## Thoroughness: fix the pattern, not the named instances

When a user points out a problem on N things, check every other instance of that pattern in the same scope before calling it done. Named instances are examples.

## Commands

`bun install` and `bun run dev` start everything on `.dev/data`; open core at `localhost:8792`, which proxies Vite. `bun run test` runs every test offline, files in parallel. `bun run check` runs Biome (lint and formatting), typecheck and the docs check; `bun run format` writes formatting; `bun run docs:gen` rewrites `docs/reference.md`. `docker compose -p <name> up --build --wait` builds and runs the images.

## Boundaries

- **Ask first:** redeploying a live install (the owner's daily one on another machine, or compose project `cortex` from this checkout, `localhost:8791`), any commit or push the task did not ask for, an obscure or heavy dependency (a well-known, maintained one pinned exactly needs no ask), a destructive data or volume operation.
- **Never:** `docker exec` into the live containers (use a throwaway container on the volume while the stack is stopped); a compose command without an explicit `-p` for a test stack; attribution lines in commits or PRs; a bypass of the release age in `bunfig.toml`; claiming output is redacted.
- **No personal data in the repo** (code, tests, fixtures, docs, commit messages), because the repo is public and history is forever: never the owner's or anyone's real names, email addresses or aliases, hostnames, domains, tailnet names, IP addresses, places, or text copied from live data (mail, tasks, memories, chats). Fixtures use invented names, `example.com`/`example.org`, documentation addresses (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`, `2001:db8::/32`) and `tail1234.ts.net`. Planning notes and agent transcripts stay in ignored folders (`claude-plans/`, `.pi-subagents/`). Before committing, read the diff for anything that came from a real account or machine.

## Extending

Adding a built-in tool, a port, a migration or an environment variable: follow [architecture, Extending](docs/architecture.md#extending).

## Gotchas

See [docs/gotchas.md](docs/gotchas.md) before touching the store, the loop, the gate, the box, the browser, Docker files, dependencies or tests.
