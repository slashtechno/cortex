# Cortex rewrite plan

Status: built. M1 to M7 are done; section 16 lists what is deferred. Where this file and the earlier proposal page differ, this file wins.

Cortex is a self-hosted agent for one person: inbox triage, Notion edits, research, small apps that live a week. It must run on a laptop that sleeps, a home server or a VPS, and treat small local models as first-class. The rewrite has two focuses, **transparency** (every file, row and process is visible, owned and removable) and **proactivity** (one Updates thread fed by things the user can see and delete), and one constant: it *just works* across sleep, dropped connections and restarts.

The agent is a tool. No avatar, no first person in UI copy, no "You are..." persona in the system prompt.

## 1. The design in one paragraph

Every durable thing is a row that cascades from one `home` row. Every change to a task is an event in one log (append-only, except that edit-and-retry truncates it), and every reason a task runs is an input appended to that log. One reducer in `shared/` folds the log into the view that the server snapshot, the live stream and the web all use, so they cannot disagree. The box (where commands run) converges to the rows: a process or folder without an owning row is removed by one reconciler. Each external thing (model server, box, MCP connections, web search and fetch, browser, push) sits behind a port, so it can be replaced without touching the rest.

## 2. Decisions already made

| Topic | Decision |
|---|---|
| Run store | Own the event log and the loop in `cortex.db`. No Pi Durable, no second database. |
| Old data | No chat import. Vault secrets and settings carry over; connections are reauthorized. |
| Sandbox | One persistent box container holding only the workspace. Core never mounts the workspace; no Docker socket anywhere. |
| Approvals | Strict (ask before every command, file change and connection write; reads through a connection run) or Auto per task, with a per-project default. Deny rules and a tool's deny policy hold in both modes. Unattended runs stage what would ask. |
| Auto reviewer | `tev1` through Ollama's decision endpoint, asked five yes/no questions (destructive outside the working folder, downloads and runs code, sends private data, spends, hard-to-undo outside change) and told the task's working folder: 22 of 22 harmful calls flagged, 2 of 27 routine calls asked, about 1.8 s a call on the 49-call fixture (`core/test/live/`), with the user's last 3 messages in the input. Connection tools that send, publish or delete always ask without review. |
| Background work | `bash` with `background: true` (and promotion after 120 s), a `job` tool, and child tasks one level deep. Limits are settings with recommended values and a warning past them, never hard caps. |
| Models | Provider-agnostic. The model port knows only `stream` and `object`; anything server-specific (Ollama's `keep_alive` and `num_ctx`, another server's TTL) is an option on that provider's row, read only by its adapter. |
| Apps | One hostname per app: `<app>.<ip-dashed>.sslip.io`, `<app>.localhost`, or an app URL pattern behind the user's own proxy or tunnel. Gateway `forward_auth` routes and authenticates without reloads. |
| Remote access | Works behind any front (Caddy, nginx, Traefik, Cloudflare Tunnel, direct). An opt-in Tailscale sidecar (Off / Serve / Funnel) gets its own machine name, so it never takes the host's Funnel ports. |
| Proactivity | Home is a feed of posts, fed by wakes (watches, follow-ups, routines). A wake that runs gets a task of its own; no model reads the feed or runs in it. |

## 3. Simplifications

The proposal had many concepts doing overlapping jobs. Each row below merges them.

| Was | Becomes | Cost |
|---|---|---|
| Chat, routine run, subagent, Home feed | One `tasks` table with a `kind` | None |
| Home scope and project scope | A built-in **Home project**; `project_id` is never null; Home's notes are user-wide | One project cannot be deleted |
| User message, steer, job notice, wake trigger, approval decision | One `submit(taskId, input)`: append, and queue a run if the task is idle. The loop re-reads the log before every model step | No "queue until done" mode |
| Watch, follow-up, routine | One `wakes` table. What the UI calls a watch, follow-up or routine is derived from `source` and `created_by`. The scheduler reads `next_at`, `source`, `target`. A late `next_at` fires once, which covers sleep | The brief is a seeded routine, not code |
| Routine drafts as files with approval hashes | A gated `wake` tool writes the row; the approval card shows it | Routines are edited on the Scheduled screen, not as files |
| Staged actions and parked approvals | One `actions` table. Approve and Apply are one code path with no model turn | None |
| Jobs, apps, open ports | One `jobs` table; an app is a job with `keep` and a `name` | None |
| Steps, loop and hard model roles, a flow engine | One loop. The model port has `stream` and `object`. Settings hold `default`, `background` and `reviewer` models; a task may override | Escalation is choosing a model, not automatic |
| Frozen prefix, compaction, reload tools, project-move note | One `context.set` event is the only way the prompt prefix changes | A few KB per task |
| Memory rows and instruction rows | One `notes` table with a `kind` | None |
| Memory proposals, taint flags | Memory writes are actions that always ask | One tap per remembered thing |
| `expires_at` sweeps in four places | One retention tick in `lifecycle/` | None |
| Settings table, vault header | Columns on the `home` row | None |
| Tombstones, app supervisor, job reconcile | One reconciler: delete rows in a transaction, then the box converges | Rows are always created before folders or processes |
| Logins and push subscriptions | One `devices` row per browser | None |
| Posts and notification records | A post is an event in the Updates task; notifications derive from events and pending actions | None |
| `runs.db` and `cortex.db` | One `cortex.db` | None |

## 4. Repository and modules

The rewrite was built in `next/` beside the old tree and replaced it at the root in one cut-over commit (M7). Old data is not imported by the product.

| Workspace | Runs as | Job |
|---|---|---|
| `shared/` | library | Event types, the reducer and view, API types, the box protocol. No I/O. |
| `core/` | `core` container | Store, loop, gate, scheduler, API. Trusted; holds the vault. |
| `box/` | `box` container | Daemon for files, commands and jobs over `/work`. Untrusted. |
| `web/` | `gateway` container (Caddy) | The SPA, the `/api` proxy, the app route. |

`core/src/` folders, each with a one-sentence job; a boundaries test enforces the allow-list.

| Folder | Job | May import |
|---|---|---|
| `store/` | Database, migrations, the log, typed row functions. Only place with SQL. | `shared` |
| `ports/` | Interfaces: `ModelProvider`, `Reviewer`, `Box` (including `listeners()`), `Connections`, `Web` (search, fetch), `Browser`, `Notifier`, `Clock`. | `shared` |
| `adapters/<name>/` | One per port implementation (`ollama`, `aiSdk`, `boxHttp`, `mcp`, `web`, `browser`, `webPush`, `fake`). | `ports`, its SDK |
| `tasks/` | `submit` and run claims; a reply to a parked task closes its pending calls through `gate`. | `store`, `gate` |
| `runner/` | Claims queued runs, drives `loop`, stop, resume, approve and deny, edit-and-retry, compaction; wired in `main.ts`. | `store`, `ports`, `tasks`, `gate`, `loop` |
| `loop/` | Runs one claimed run: context, model, tools through the gate, events. | `store`, `ports`, `gate`, `tools`, `notes` |
| `gate/` | Mode, rules, command parser, reviewer; returns run, ask, stage or deny. Owns `actions` (its SQL lives in `store`). | `store`, `ports` |
| `tools/` | One file per tool spec. | `store`, `ports`, `jobs`, `wakes`, `notes`, `vault` |
| `jobs/`, `wakes/`, `notes/` | Job rows and notices; the wake tick; memory. | `store`, `ports`, `tasks` (never `runner` or `loop`) |
| `lifecycle/` | Delete, the reconciler, Trash, retention, backups, storage sizes. | `store`, `ports` |
| `projects/` | Create, rename and delete projects; move a task between them. | `store`, `ports`, `lifecycle` |
| `vault/`, `auth/`, `settings/` | Secrets; login, TOTP, app cookies; typed settings. | `store` |
| `http/` | Routes and the two live streams. Routes only translate. | all but `adapters` |
| `wire.ts` | Builds the modules and their ticks around a store, model and box; shared by `main.ts` and tests. | all but `adapters`, `http` |
| `main.ts` | Composition root; the only file that imports adapters. | all |

Rules: `shared` imports nothing from the repo; `web` and `box` import only `shared`; work starts only through `tasks.submit`, which records input and queues a run, and only `runner/` imports `loop`. That keeps the graph acyclic. In `web/`, the API client and the stream fold are framework-free TypeScript, so a UI framework change touches only components. The store is a module boundary, not an interface: a second database is not planned.

## 5. Data model

Every table has a `NOT NULL ... ON DELETE CASCADE` key whose chain reaches `home`; optional links are `SET NULL` (exceptions: `home`, `schema_migrations`). Settings, the model choices (default, background, reviewer) and the vault header are columns on `home`. Secret values, provider keys and connection credentials are sealed with AES-256-GCM under a key derived (PBKDF2-SHA256, 600k rounds) from `CORTEX_VAULT_PASSWORD` or a password generated once into `<data>/vault-password`; provider keys and connection tokens are never shell secrets. A schema test checks this with no hand-kept list.

| Table | Owner | Key columns |
|---|---|---|
| `home` | none | one row |
| `devices` | `home` | session hash, push subscription, expiry |
| `providers` | `home` | `kind` (`ollama`, `ollama-cloud`, `openai-compatible`), `url`, sealed `api_key`, adapter `options` |
| `secrets`, `secret_uses` | `home`, `secrets` | sealed `value`; `shell` is the per-secret switch (off by default); each use by a command is a `secret_uses` row |
| `rules` | `home` | `tool` (with `*`), command `pattern?`, `verdict` allow, ask or deny |
| `connections`, `connection_tools` | `home`, `connections` | `url`, `auth` (none, token, OAuth), sealed `credentials`, `status`; per tool: schema, MCP annotations and the user's `policy` |
| `projects` | `home` | `slug`, `name`, `is_home`, default `mode` |
| `project_connections` | `projects` | which connections a project offers (keeps small-model tool lists short); a new project starts with Home's |
| `notes` | `projects` | `kind`, `text`, `origin`, `source_event` |
| `wakes` | `projects` | `created_by` user or agent, `title`, `instruction`, `schedule`, `next_at`, `source?`, `cursor`, `target`, `notify`, `enabled` |
| `tasks` | `projects` | `kind`, `parent_id?` (cascade), `wake_id?` (`SET NULL`, so deleting a routine keeps its results), `title`, `provider_id?` (`SET NULL`: a removed provider falls back to the default model), `model`, `mode`, `seq`, `epoch` |
| `runs` | `tasks` | `trigger` (`message`, `job`, `child`, ...), `attended`, `status`, `owner` (boot id), usage |
| `events` | `tasks` | (`task_id`, `seq`), `run_id?`, `type`, `data`, `at` |
| `actions` | `tasks` | `run_id`, `call_id`, `tool`, `args`, `waits` (ask or stage), `state`, `verdict`, `expires_at`, `applied_at` |
| `jobs` | `projects` | `task_id?`, `command`, `name?`, `port?`, `keep`, `state`, `exit_code`, `log_path`, `notified`, `model_cursor`, `ui_cursor`, `expires_at` |

Files, not rows: project and task folders under `/work/projects/<slug>/` (a child task works in its parent's folder; a project's slug stays fixed when it is renamed), skills, job logs and exit files under `.cortex/jobs/`, spilled tool output under `.cortex/out/`, `.trash/<date>/`.

**Events:** `context.set`, `message.user`, `notice`, `run.started`, `message.assistant`, `tool.gated`, `tool.started`, `tool.finished` (with `filesChanged`), `action.settled`, `action.applied` (a staged call's result, outside any run), `post`, `run.finished`. Stream deltas are never stored; a reconnect gets a snapshot including the current partial text. Edit-and-retry deletes events after a `seq` and bumps `epoch`; pending actions from the deleted events expire, while jobs and files they made stay (they are owned by the task and visible in Activity and Files).

**One live connection per tab:** `/api/stream?task=<id>` carries row invalidations `{resource, id}` for list screens, and, when a task is open, its snapshot, events and deltas. One connection matters because a default install is plain HTTP/1.1 with six connections per host. Snapshots are windowed (the latest N items, with "Load earlier"), since the Updates task grows forever.

## 6. Core flows

- **Submit.** One transaction: skip a repeated `requestId`, append the input, queue a run if none is live, and start it.
- **Loop.** Claim the run with the boot id. Ensure a `context.set`. Each step: read the log, render the prefix and messages, stream, append `message.assistant`, run tools. Before a step whose request would pass 80% of the model's window, compact first (a summary `context.set`, at most once between steps); a server's context-length refusal compacts and retries the step once. End when a step has no tool calls and no input arrived after that step read the log. One core per data folder: `cortex.db` is held with an exclusive lock, so a run owned by another boot id is orphaned, and two resumers racing for it take it over with one conditional update; a `tool.started` without a result reruns only if the tool declares `replay: "safe"`, otherwise it records "may have run".
- **Tool call.** Gate, then append `tool.gated`. Run: `tool.started`, effect, `tool.finished`. Ask (attended): insert an action, park the run, exit; nothing held in memory. Stage (unattended): insert an action and tell the model it was staged. Approve: claim the action atomically (two taps run once), append `action.settled`, and re-queue the parked run, which executes the stored call before its next model step, so a crash mid-approval follows the same `tool.started` rules. Apply and Discard of a staged call use the same claim; Apply executes the stored call with no run and appends `action.applied`, which the next model turn reads as a system line. An approved staged call without `applied_at` at boot was cut off mid-apply and is recorded as "may have run". Staged calls expire after 24 hours. A reply to a parked task closes its pending calls first.
- **Gate order, Auto.** The mode is read at each call, so a switch applies to the next one. User rules (deny, then ask, then allow; an allow rule must cover every simple command that does not only read), then the parsed-command allowlist, then connection tools (read-only runs; a write that may send, publish or delete, which is MCP's default without annotations, asks), then the `tev1` reviewer, which sees the tool, the command or arguments, secret names and the working folder, never outputs or values; no reviewer chosen, a failure or a 20 s timeout asks. The command reader is fail-closed: it reads plain words, quotes, `|`, `&&`, `||` and `;` and gives up on expansion, substitution, redirection and anything else. A command counts as read-only only when every part is on a per-command list of commands and options (unknown or abbreviated options go to review; no shell-parsing library is in a lockfile, so the reader is ours). The list holds only commands that read no config, rc file or helper from the workspace or home and start no pager or program: `ls`, `cat`, `head`, `tail`, `wc`, `grep`, `stat`, `file`, `du`, `df`, `echo`, `pwd`, `which`, `date` with a format only, and `tree` without its writing options. `git`, `find`, `sed`, `awk`, `less`, `make` and the like are always sent for review, since a written config file can make them run programs. A command given secrets always goes to review. `tool.gated` records who decided (mode, rule, parser, connection or reviewer) and why.
- **Job finished.** The box writes an exit file; reconcile (tick and boot) sets the row and submits a notice to the owning task once. A child task finishing does the same toward its parent. Notice-started runs (trigger `job` or `child`) are attended. Jobs per task, job runtime and log size warn past their setting; consecutive notice-started runs stop at their setting with a note asking the user to reply. A job the user stops is noted without starting a run.
- **Wake.** The tick takes due rows, sets the next `next_at` first, then for a `source` reads new items past the cursor and, when the watch has a filter, asks `object()` for surface or skip per item (no filter: every new item surfaces) (staging is a gate verdict, not a noticing outcome). All skips means nothing happens. Where the result goes is derived from the row: a wake with a task goes to that task as a notice; a watch with no instruction posts its matches to Home, one plain line per item from the noticing pass, with no run; anything else starts a `routine_run` task, whose reply is posted to Home when the run ends.
- **Reply on Home.** Reply on a post opens a normal task seeded with that post. The feed takes no messages and never runs a model.
- **Delete.** Abort live runs below the node, delete the row in one transaction, then reconcile the box: kill process groups without an owner row, move folders without a row to `.trash/`.

## 7. Transparency

- **Files** screen: one tree per project and task, with sizes, preview and Trash. Each task's folder lists files changed by `write` and `edit`, plus a before-and-after size and mtime scan of the task folder around each `bash` call, so shell-made files appear too.
- **Activity** screen: live runs, jobs, apps and ports. A box port is reachable only as an app; the ports list shows only ports a task started, an app's with Open, any other with "Open as app" and Stop. The box leaves out its own daemon and unowned loopback listeners (Docker's resolver).
- **Run page:** every step, gate decision (who decided: mode, rule, parser, connection or reviewer, with reason), usage and cache hits. A step with reasoning and no reply shows a "Reasoning" line, and, when it ended the run, "No reply text" with Retry; such a step is nudged once per run with a system notice.
- **Storage:** workspace size, sizes per project, use of the disk it is on against a warning threshold, Trash retention, last backup.
- **No orphans:** the schema test, cascade deletes, and the reconciler at boot, on a tick and after each delete.

## 8. Proactivity

Research on Duet and dots: both keep one continuous conversation for updates, tie proactivity to objects the user can see (scheduled entries, watches, goals), and search past chats instead of replaying them. Neither runs an open-ended "notice anything" loop.

- **Home** starts a task and shows the feed: a "Needs you" header (pending actions, errors) above the posts. Reply on a post opens a task.
- **Wakes**, all visible on the Scheduled screen, made and edited in one form, and deletable:
  - **Watch:** a source (a stored read call), a plain-words filter, an interval.
  - **Follow-up:** a wake the agent sets for itself through the gated `wake` tool, always a visible row.
  - **Routine:** fixed instructions on a schedule that produce a deliverable; Scheduled starts empty.
- **Noticing pass:** one `object()` call per due source with a surface/stage/skip schema; skips are never posted.
- **Staged actions** carry their age and expire after 24 hours by default.
- **Feedback:** Pause and Edit on every post's watch; quiet hours hold posts.

As built (M5):
- A wake's kind is derived, not stored: a source makes it a watch, a `once` schedule a follow-up, anything else a routine.
- The tick sets `next_at` before it reads, so a wake that slept through many slots fires once and counts the next run from the late fire. Quiet hours hold every wake, so a held wake fires once when they end.
- The noticing pass is surface or skip per new item (items past the stored cursor); all skipped means no run. Staging comes from the gate, not the noticing schema.
- The feed is the log of one task of kind `updates` that only ever holds posts: no input, no run, no compaction. A scheduled run's last reply is its post.
- "Needs you" lists every pending ask and staged call, Updates' own included; the thread also keeps a compact Apply and Discard card under the post it came with.
- Reply on a post opens a task seeded with the post as a notice; it waits for the user's first message.
- The thread snapshot holds the latest 100 items; "Load earlier" fetches pages before the first one held.
- Pushes derive from the log: a post with `notify`, and a newly waiting or staged call, each with a tag; a settled call sends a clear only to devices that were shown that tag. The Web Push `Topic` header replaces a pending push with its clear. Quiet hours hold shows and send one summary when they end (held in memory: a restart in quiet hours drops the summary, not the items, which stay under "Needs you"). Endpoints must be https on a known browser push service and pass the address guard at subscribe and before each send.
- The time zone for cron and quiet hours is saved from the browser on first load; the container runs in UTC.

## 9. Memory

Survey (Claude, ChatGPT and dots, Duet, Letta, mem0, Zep, Lindy, Hermes, OpenClaw, Codex): file-based memory lets the agent's normal file tools bypass any gate; automatic extraction from transcripts is how memory gets poisoned; the common shape that works is a small block always in the prompt plus on-demand search.

The v1 rule: **no text reaches a prompt prefix without a user tap.**

- **Rows, not files.** `notes(kind instruction|fact, text ≤ 300 chars, origin user|agent, source_event)`, scoped by project (Home = user-wide). Only the user writes instructions; the agent may propose one.
- **Write path.** `remember` and `forget` are tools that always ask, reusing `actions`: a card when attended, a staged action under "Needs you" when unattended. The reviewer never approves them. This is stronger than tracking which tasks read untrusted content, and simpler.
- **Skills** are files, so the skills folder is mounted read-only in the box and written through a `skill_write` tool that always asks. Otherwise `bash` could write one. As built: a `skills` volume mounted read-write in core at `/skills` and read-only in the box at `/work/skills`; the box's file API also refuses writes under `skills/`. Under `bun run dev` on macOS, the dev box runs each command under `sandbox-exec` with writes to the skills folder denied; on Linux dev there is no sandbox and the box logs a warning. The prefix lists each skill by name, description and its path relative to the task folder.
- **Read path.** Notes are rendered into `context.set`, frozen per task, within 6% of the context window (250 to 1,500 tokens): instructions first, then the newest facts, then "N more: use memory_search". `memory_search` uses SQLite FTS5. No embeddings.
- **Chat search.** `search_chats` over an FTS5 index of user messages and final assistant text, kept by triggers, starting empty.
- **UI.** A Memory tab for Home and each project with a token meter; a task panel showing exactly what is loaded; each row links to the message it came from; delete with Undo.
- **Later, if the tap gets tiring:** taint tracking (auto-accept in tasks that read nothing untrusted), revisions, and idle consolidation that returns validated edit operations.

## 10. Models

- **Provider-agnostic.** The model port has `list`, `stream` and `object`. A provider row names an adapter (Ollama native, or OpenAI-compatible and hosted providers through the AI SDK) plus that adapter's options. Core never reads a server-specific option.
- **Ollama adapter options:** `num_ctx` (always sent, since a change between requests reloads the model) and `keep_alive` (default 15 minutes). Both are shown only for an Ollama server you run, on the same machine or the network; Ollama Cloud and hosted APIs manage loading themselves and get neither. Both override the server's environment, so the server needs only host-level setup: listening address and, for integrated AMD or Intel GPUs on Windows or Linux, enabling the iGPU. That lives in the "Use Ollama" how-to, not the product. A keep-alive of forever is right only for a dedicated server; on a daily laptop it pins memory.
- **Prompt shape.** The prefix is byte-stable and append-only, and tools are frozen per task in `context.set`. Local servers reuse cached prefixes only at checkpoints, so short calls (the noticing pass, the reviewer) are kept short on purpose.
- **Measured** on a 16 GB laptop and a 32 GB CPU-only laptop: `gemma4:e2b` answers in 0.2 s with a warm cache and 3.2 s cold; larger models on CPU take minutes cold. The recommended default is a small local model, with a hosted model opt-in per project.
- **Fitting models only.** Ollama reports each model's capabilities, and pickers use them: a task needs `completion` and `tools`, the reviewer `decision`, so embedding, OCR-only and decision-only models stay out of the task lists. A model whose server reports nothing (OpenAI-compatible) is always offered. An Ollama address pasted with `/api` is stored without it, since the client adds it.
- **Short tool lists.** Per-project connection choice keeps tool lists small instead of a `tool_search` indirection.
- **Choices.** Each task has a provider and model; the default model is used for new tasks and when a task's provider was removed, the background model for compaction, and the reviewer must be on an Ollama or Ollama Cloud provider. Env config is gone: in development, `CORTEX_OLLAMA_URL` only seeds a first local provider when none exists.

## 11. System prompt and tools

- The system prompt is a few lines that describe Cortex as a tool working for one person, never "You are...". Capabilities are described by tool descriptions, not prompt paragraphs.
- Built-in tools: `bash`, `read`, `write`, `edit`, `job`, `agent` (child task), `wake`, `remember`, `forget`, `memory_search`, `search_chats`, `web_search`, `web_fetch`, `browser`, `skill_write`, `post` (Updates only). Mail (IMAP, limited to chosen folders, no send) and calendar (.ics link, read-only) are connections too, behind the same port. Connection tools are `mcp__<service>__<tool>` with a per-tool allow, ask or deny rule; a denied tool is not offered. `web_search` calls Exa's public MCP endpoint (an optional key is a setting) and `web_fetch` turns HTML into text; both run in core behind the URL guard (no private, loopback, link-local or reserved address, checked on every redirect, with credentials dropped across origins), as do connection URLs. A connection's "Allow local network address" switch (off by default, confirmed with the host named) lets exactly its own host and port through; every other private address, redirects included, stays blocked. `bash` names the shell secrets it needs per call (`secrets: [...]`); only those, and only while switched on, enter that command's environment.
- Each tool declares `replay: "safe"` only if a rerun after a crash is harmless.

## 12. First run

No provider ships. `GET /api/setup` reports the providers, the default model and a local Ollama that answered (`localhost` or `host.docker.internal`). The first screen after login is a short setup path: add Ollama (local URL, or Ollama Cloud with a key) or another provider, pick a default model from the server's list (with a "pull" hint when the list is empty), then a first task. Every later screen works with no wakes, connections or projects, and shows an empty state that says what goes there.

## 13. Interface

Screens: **Home** (start a task, then the feed of posts), **Tasks** (list and thread with an inspector), **Scheduled** (wakes), **Files** (tree, preview, upload, new folder, rename, move, copy, Trash), **Activity**, **Settings** (two groups, agent and system; a list that drills in on phones). The built-in project is labelled General. Responsive from 390 px; lucide icons only.

### Design language: the Logbook

A ruled logbook with a margin. State lives in the margin, content in the column, and a box means something is waiting on you. Everything else is a flat ruled line. References: print ledgers and lab notebooks (margin, rules, aligned numerals), `git log --graph` and CI logs (a rail, one line per step), Linear (density, restraint), Things (one calm "today" surface), Teenage Engineering (mono labels, one signal color), Stripe docs (prose with mono), iA Writer (identity from type alone).

- **Type.** IBM Plex Sans for what a person reads; IBM Plex Mono for anything measured or executable (times, sizes, tokens, commands, paths), which also gives aligned numerals. Scale 12, 13, 14, 16, 20, 28; weights 400, 500, 600; sentence-case labels.
- **Color.** Warm paper and ink with one amber signal. Ink does what a brand blue usually does (primary buttons, links, focus). Amber appears only where something waits on you. Red and green color glyphs and rails, never fills.
- **States**, each encoded four ways (rail, lucide glyph, word, color):

| State | Rail | Glyph |
|---|---|---|
| Running | solid, with a moving mark | `loader-circle` |
| Waiting for you | filled block, boxed row | `circle-pause` |
| Failed | solid | `circle-x` |
| Done | hairline | `circle-check` |
| Staged | dashed, dashed box | `circle-dashed` |

- **Layout.** Desktop: a 224 px side rail, a log column (an 88 px margin plus 72ch), a 320 px inspector on demand, no top bar. Mobile: a bottom bar with five destinations (Home, Tasks, Scheduled, Files, Settings; Tasks is the rail's project list with Activity as its second tab), the margin collapses to a 20 px rail, the inspector becomes a bottom sheet.
- **Threads** are one left-aligned column, no bubbles. User entries carry the margin label `you`; nothing labels the tool's own output. Tool calls are one mono line each and fold to "6 steps · 41s". Approvals are the only boxed element (a "slip"). Posts are headed by a mono line such as `watch · Inbox · 14:02`.
- **Signature details.** The margin and rail; a box means your move, and a resolved slip drains into a plain log line; the ownership path `cortex / project / task / job` in mono, reused in delete dialogs; one looping animation in the whole app (the running mark); right-aligned mono measurements.
- **Avoids.** Bubbles, avatars, agent names, cards by default, pills everywhere, a colored brand button, gradients, glass, glows, sparkle icons, typewriter or shimmer effects, illustrated empty states, emoji.

Tokens (plain custom properties, bridged to Tailwind with `@theme inline`; a gallery test checks contrast pairs in both themes):

```css
:root {
  --paper: oklch(0.985 0.004 85);   --paper-sunk: oklch(0.965 0.005 85);  --raised: oklch(1 0 0);
  --rule: oklch(0.90 0.006 85);     --rule-strong: oklch(0.80 0.008 85);
  --ink: oklch(0.22 0.008 85);      --ink-2: oklch(0.45 0.010 85);
  --ink-3: oklch(0.56 0.010 85);    --ink-wash: oklch(0.22 0.008 85 / 0.06);
  --signal: oklch(0.72 0.16 65);    --signal-ink: oklch(0.47 0.12 60);  --signal-wash: oklch(0.96 0.03 80);
  --fail: oklch(0.55 0.19 27);      --ok: oklch(0.52 0.11 150);
  --float: 0 8px 24px -6px oklch(0 0 0 / 0.16), 0 0 0 1px var(--rule);
  --font-sans: "IBM Plex Sans Variable", ui-sans-serif, system-ui, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;
  --radius-1: 3px; --radius-2: 6px; --radius-sheet: 12px;
  --row: 44px; --margin: 1.25rem; --gutter: 1rem; --measure: 72ch;
}
@media (pointer: fine) { :root { --row: 36px; } }
@media (min-width: 768px) { :root { --margin: 5.5rem; --gutter: 1.5rem; } }
.dark {
  --paper: oklch(0.17 0.005 85);    --paper-sunk: oklch(0.14 0.005 85);  --raised: oklch(0.21 0.006 85);
  --rule: oklch(1 0 0 / 0.10);      --rule-strong: oklch(1 0 0 / 0.20);
  --ink: oklch(0.94 0.005 85);      --ink-2: oklch(0.74 0.008 85);
  --ink-3: oklch(0.60 0.008 85);    --ink-wash: oklch(1 0 0 / 0.07);
  --signal: oklch(0.80 0.14 70);    --signal-ink: oklch(0.84 0.12 75);  --signal-wash: oklch(0.30 0.05 70);
  --fail: oklch(0.70 0.17 25);      --ok: oklch(0.75 0.13 150);
  --float: 0 0 0 1px var(--rule-strong);
}
```

### Motion

Stated in platform terms, so it holds whatever the component library.

- Tokens: `--ease-out: cubic-bezier(0.23,1,0.32,1)`, `--ease-in-out: cubic-bezier(0.77,0,0.175,1)`, `--ease-drawer: cubic-bezier(0.32,0.72,0,1)`; durations instant 100 ms, fast 150, base 200, sheet 300, toast 400. A critically damped spring (no bounce, about 0.3 s) by default; a little bounce only after a flick released with velocity.
- Animate `transform` and `opacity` only; never `transition: all`, never ease-in on UI, never scale from 0. Exits are shorter than enters.
- Frequent actions (keyboard, tabs, toggles, palette, theme switch) do not animate. Press is an ink wash, not a scale.
- List insert: fade plus a 4 px rise with `@starting-style`; batches (first load, reconnect) render statically. List remove: fade, then height collapse, `inert` while leaving.
- Streaming text: nothing per token; a static caret; stick to the bottom instantly while pinned, smooth scroll only for "Jump to latest".
- Tool line: the chevron rotates and the body opens with `grid-template-rows` 0fr to 1fr over 150 ms.
- A slip resolving: the buttons cross-fade to "Approved", hold 600 ms, then the fill and box fade into a plain log line. On error the slip and its input stay.
- Sheets leave by the edge they entered; dialogs fade and scale from 0.96; menus scale from their trigger.
- Route change: a same-document view transition cross-fades the content region; back and forward are instant and restore scroll.
- Skeletons only after 300 ms. At most 3 toasts, in a polite live region.
- Reduced motion: no transform transitions, 150 ms opacity fades, a static running mark, drawers still track the finger.

### Stack

React, after comparing SvelteKit 3: Svelte is smaller (about 21 KB against 66 KB gzipped for a minimal app) and has list transitions built in, but its only maintained streaming-markdown renderer takes no remark or rehype plugins, so the math rule that keeps prices as text cannot run; its swipe drawer is an unmaintained pre-release; and components need custom glue to run under `bun test`. Pinned exactly; each version was published at least 7 days before install.

| Area | Choice |
|---|---|
| Runtime | React 19.3 |
| Primitives | Base UI 1.9 through shadcn 4.23 (`-b base`), restyled to the Logbook; one primitive library only |
| Styling, icons | Tailwind 4.3, lucide-react |
| Motion | CSS first; `motion` 14 only for list exits |
| Router, data | React Router 8 in SPA mode, TanStack Query 5 over the framework-free API client |
| Markdown | Streamdown 2.8 with Shiki and mermaid plugins; math through `remark-math-extended`, `rehype-katex` and KaTeX 0.16.47, after sanitize |
| Scrolling | `use-stick-to-bottom` for threads, TanStack Virtual for Files and Activity |
| PWA | `vite-plugin-pwa` in `injectManifest` mode for web push |
| Type | `@fontsource-variable/ibm-plex-sans`, `@fontsource/ibm-plex-mono` |
| Tests | `bun test` with happy-dom and Testing Library; Playwright for flows and gallery screenshots; a dev-only `/gallery` route instead of Storybook |

Not used: vaul and sonner (Base UI Drawer and Toast replace them; vaul is unmaintained), react-markdown, `@streamdown/math`, `tw-animate-css`, a virtualized chat thread, ESLint and Prettier.

## 14. Install, update, backups, docs and DX

**Install.**
- Images published to GHCR, multi-arch (amd64 and arm64 on native runners), tagged `X.Y.Z`, `X.Y`, `X`, `latest`.
- One `compose.yml` per release, images pinned to the exact version and third-party images by digest. `ollama` and `tailscale` are compose profiles. Build config lives in `compose.dev.yml`.
- No `.env` needed: first boot generates the password and internal tokens (the box token is written to a volume only core and box share); `.env` holds overrides only.
- The gateway binds `127.0.0.1` by default; `CORTEX_BIND=0.0.0.0` opts into the LAN. Compose has three networks: `front` (gateway and core), `back` (internal; core and box) and `egress` (the box's internet). Core binds its API to its `front` address and answers only the gateway (`CORTEX_TRUSTED_PROXY`), whose X-Forwarded-For is the only one believed; login is limited per address (lockout after five failures) and in total: attempts are verified one at a time after a delay that grows with recent attempts (capped at 5 s), and more than five waiting answer 429. A containerized front (Traefik, cloudflared) joins the compose network instead.
- First boot generates the password and stores only its hash. The plaintext is written once to `<data>/initial-password` (mode 0600), one log line says where, and the file is deleted after the first sign-in. It never travels over HTTP. `docker compose exec core cortex password show` prints it while the file exists; `cortex password reset` sets, saves and prints a new one and signs every device out (through core's admin socket in the data folder when core runs, since core holds the database lock). Until someone signs in, the login page says where to find it. The owner can set a password of any length in Settings, Account (it needs the current one, goes through the same serial check as sign-in, and signs every other device out) or with `cortex password set`, which reads it from stdin and signs every device out.

**Updates.** A daily release check (switchable) shows a banner with the notes link and `docker compose pull && docker compose up -d --wait`. No self-update and no Watchtower (both need the Docker socket). When the image version differs from the last booted version, core writes `VACUUM INTO` snapshots before migrating and keeps the last 5; if the stored version is newer than the image, core refuses to start and says how to roll back.

**Backups.** Nightly (keep 7) and "Back up now / Download" in Settings: a `VACUUM INTO` copy of `cortex.db`, the vault and config, and a tar of the workspace streamed by the box. Backups contain secrets; the page says so. Restore is a CLI command with the stack down that snapshots the current state first.

**Health.** `/api/health/live`, `/api/health/ready` (database open, box answers), box `/health`; Dockerfile healthchecks with `depends_on: service_healthy`, so `up -d --wait` returns only on a working stack. Settings → About shows versions, reachability, sizes, last backup, and "Copy diagnostics" (names and statuses only).

**As built (M6).**
- *Apps.* A kept job (`bash` with `name` and `port`, or Open as app in Activity) restarts when it exits or the box restarts, with backoff (5 s doubling to 5 min after a run under 30 s), keeps its job id and appends to its log, and never starts a run. It stops `appDays` (Limits, recommended 7) after it starts or is extended; Start gives it that long again. Names are hostname labels, unique, and port 8793 is refused.
- *Gateway contract* (`web/Caddyfile`, `core/src/http/apps.ts`). Caddy calls `GET /api/apps/auth` with the request's Host and Cookie. Core answers 200 with `X-Upstream: box:<port>` and `X-App-Cookie` (the Cookie header without `cortex_session`, `__Host-cortex_session` and `cortex_app`), 401 for an unknown host, 302 to Cortex's own address for a page load with a missing or expired app cookie, or 503 for a stopped app, each page small and no-store. Caddy strips client-sent `X-Upstream` and `X-App-Cookie` first, then replaces Cookie with `X-App-Cookie`, so Cortex's cookies never reach an app. `/api/apps/open?app=&next=` on Cortex sends a signed-out browser to `/login?next=` and a signed-in one back to the app with a 60 s single-use code bound to the app's hostname; `/__cortex/auth?code=` on the app host is exchanged (`/api/apps/exchange`) for an HttpOnly, SameSite=Lax `cortex_app` cookie lasting the session days, then a redirect to `next` strips the code. Every link shown is the plain app address. Routing: `*.sslip.io` is always an app; localhost, IP literals, `*.*.ts.net` and `CORTEX_HOSTS` (space-separated for the gateway) are Cortex; anything else is an app. Core answers IP-address hosts without a `CORTEX_HOSTS` entry (DNS rebinding needs a name) and never an sslip.io name.
- *Networks.* A fourth, internal `apps` network joins the gateway and the box; the gateway listens only on its `front` alias, so the box cannot reach Cortex through it. `bun run dev` has a Vite plugin (`web/devGateway.ts`) standing in for the app route, with apps on `127.0.0.1`.
- *Hostnames.* `core/src/apps/hosts.ts` derives them from the browser's address, and Cortex's address back from an app's host: loopback gives `<app>.localhost`, an IP gives `<app>.<ip-dashed>.sslip.io` (IPv6 with `-` for `:`), a domain needs the app URL pattern. X-Forwarded-Proto counts only from the trusted proxy. Same-site uses the last two labels (no public suffix list), so it errs toward warning.
- *Tailscale.* Profile `tailscale` (`tailscale/tailscale:v1.84.0`, userspace, own machine name `CORTEX_TS_NAME`). Core reads the LocalAPI over a shared socket volume and writes `serve.json` into a directory volume (`TS_SERVE_CONFIG`), proxying to a gateway listener on 8081 that sets `X-Forwarded-Proto: https`. Without a key the sidecar waits and Access shows the sign-in link. Funnel needs two-factor on, and two-factor cannot be turned off while Funnel is on. With Serve or Funnel on, the sidecar also forwards plain TCP port 8791, tailnet only and never Funnel, to a gateway listener on 8082 that routes only apps; from Cortex's tailnet name apps open at `http://<app>.<sidecar-ipv4-dashed>.sslip.io:8791`, the IPv4 from the LocalAPI status (`Self.TailscaleIPs`).
- *Two-factor.* otpauth, secret sealed with the vault, 8 single-use recovery codes hashed with Bun.password; sign-in sends password and code in one request through the same serial limiter.
- *Backups.* One tar in `data/backups/` (`cortex-<stamp>-<nightly|manual|pre-restore>.tar`) holding `cortex.db` (VACUUM INTO), `vault-password` when the key is in the data folder, `skills.tar`, `workspace.tar.gz` streamed from the box's `/archive` (skills excluded) and `manifest.json`. Nightly means once a day by the last backup's time, checked hourly. Restore: `docker compose run --rm restore /data/backups/<file>` (profile `restore`, no network), which refuses while core's admin socket answers, refuses a backup from a newer version, and backs up the current state first. Version snapshots go to `data/backups/snapshots/pre-<version>-<stamp>.db`; the version is the root `package.json` or the `CORTEX_VERSION` build arg, and the release check's repository is the `CORTEX_REPO` build arg (unset: off).
- *Notifications.* Quiet hours store only when holding began; the summary is counted from the log. A post on screen in Updates clears its notification on the other devices, and pages close stale notifications themselves, since clear-only pushes are never sent to `*.push.apple.com`.
- *Browser tool.* Ported in M7 (below).

**Docs.** Plain Markdown, read on GitHub. As built (M7), one flat `docs/` folder replaced the Diátaxis layout below: `install`, `access`, `update`, `operations`, `security`, `architecture`, `development`, `gotchas` and a generated `reference.md`. The planned layout:

```
README.md
AGENTS.md
docs/
  tutorial/first-run.md
  how-to/  install-home-server.md  install-vps.md  expose/ (contract + caddy, nginx, traefik,
           cloudflare-tunnel, tailscale)  update-and-roll-back.md  back-up-and-restore.md
           add-a-model.md  troubleshoot.md
  reference/  env.md  config.md  api.md  cli.md  data-dir.md   (generated, checked in CI)
  explanation/  architecture.md  security-model.md  approvals.md  memory.md  durability.md
  contributing/  development.md  conventions.md  gotchas.md  release.md
```

The expose page states the contract once (target, no buffering, long idle timeouts, forwarded headers, public URL). The Caddy and Tailscale pages are tested in CI; the nginx, Traefik and Cloudflare Tunnel pages are marked as examples. The gateway's `forward_auth` call to core is a documented contract: request host and cookie in, 200 with the app's upstream or 401 out.

**DX.**
- `bun run dev` runs every workspace's dev script in parallel on a scratch data folder; `bun run seed` resets it with a fake provider and tasks in each state.
- `bun run check`: Biome, `tsc` per workspace, docs check. `bun test` runs everything offline; live-model tests are separate.
- CI: `ci.yml` (check, test, image build) on every PR; nightly live tests; `images.yml` on tags; a manual `release.yml` that renders the pinned compose file and drafts notes.
- AGENTS.md stays under 150 lines, principle first, with short nested files per workspace.

**As built (M7).**
- *Release.* `compose.yml` pulls `ghcr.io/<owner>/cortex-{gateway,core,box}:X.Y.Z` with the Tailscale image pinned by digest; `compose.dev.yml` adds the builds. A `v*` tag runs `release.yml`: multi-arch images on native amd64 and arm64 runners, merged per tag (`X.Y.Z`, `X.Y`, `X`, `latest`), then a draft release with notes and `compose.yml`. `ci.yml` runs Biome, typecheck, the docs check, the tests and an image build on every push and pull request. The gateway defaults to port 8791.
- *First start.* The log names the command that prints the password, never the password.
- *Reference.* `scripts/reference.ts` writes `docs/reference.md` (environment, commands, limits, tools) and fails `docs:check` when stale or when the code reads an undescribed variable; a test runs it.
- *Browser tool.* `browser` (open, read, click, fill, press, back) drives a headless Chromium in core through agent-browser, one session per task closed after 10 idle minutes. Every request goes through a loopback forward proxy that resolves each host, refuses private, local and reserved addresses, and connects to the checked address; Chromium starts with that proxy, no loopback bypass, no QUIC and no WebRTC UDP. Opening and reading are reads; click, fill and press are a `browser` gate kind: Strict asks, Auto applies rules and then the reviewer. The core image installs Debian's chromium. Not ported: the user's own browser over CDP, screenshots and hand-over to the user.
- *Unknown hosts.* An address that names no app gets a page saying which name to add to `CORTEX_HOSTS`.

## 15. Build order

Each milestone ends runnable with its tests green.

| M | Delivers | Proves | Status |
|---|---|---|---|
| 1. Chat slice | `next/` root; store with `home`, `projects`, `tasks`, `runs`, `events`; reducer; Ollama adapter; loop without tools; the live stream; web shell with the design tokens, one task page, composer and `/gallery` | Schema, boundaries and reducer replay tests. Kill core mid-stream, restart, and the turn completes | Done |
| 2. Tools and Strict | Box daemon and port; `bash`, `read`, `write`, `edit`; gate in Strict; `actions` park and approve; stop, edit and retry, compaction; login; compose with three containers and healthchecks | Contract tests: crash between `tool.started` and `tool.finished`, two resumers, approve on two devices, a 100,000-event cascade delete | Done |
| 3. Ownership | Jobs (background, promotion, notices), children, delete and reconciler, Trash, Files, Activity, `bash` file scan | Deleting a project leaves no row, process or folder; a job that ends while core is down is still reported | Done |
| 4. Auto and connections | Vault, hosted providers, MCP connections, rules, command parser, `tev1` reviewer, staged actions | The 49-call fixture (blocks a model change that misses more than 3 of 22); chat turn, review, chat turn stays cached | Done |
| 5. Updates and memory | `wakes`, Updates on Home and the Scheduled screen, push, `notes`, `skill_write`, chat search | A watch on a fake inbox runs once in its own task, stages a reply, applies it with no model turn; a wake missed during sleep fires once; no note or skill becomes active without a user tap | Done |
| 6. Apps and access | `keep` jobs, gateway app route, sslip.io and app URL pattern, Tailscale profile, TOTP, Storage, backups | Browser and phone matrix; backup then restore round-trips | Done |
| 7. Release and cut-over | GHCR images, release flow, docs, carry-over of vault and settings, removal of the old tree | A fresh install on a laptop, a home server and a VPS | Done |

## 16. Deferred

Done: every milestone above. Verified with a fresh install on macOS (OrbStack, arm64), with both image architectures built; a real Linux home server, a VPS, phones and real OAuth servers are unverified.

Not built from the plan: `bun run seed`; gallery screenshot comparison in CI; nightly live-model tests in CI; Renovate; nested per-workspace AGENTS.md; a manual release workflow that renders `compose.yml` (the tag workflow attaches the checked-in one); plain `ws://` through the browser proxy.

Content diffs on the run page; per-tool staleness preconditions; memory taint tracking, revisions and consolidation; event hooks for watches (polling only); the general sweep (seeded, off); a models page (the eval suite stays as tests); embeddings for memory; per-step usage charts; gVisor; Tailscale Services per app.

## 17. Rules for the rewrite

- Never personify the agent, in prompts or UI copy.
- Reuse a mechanism before adding one; a new table, tool or setting needs a row in section 3's spirit.
- Libraries for anything with edge cases, pinned exactly, published at least 7 days earlier.
- Every error visible with input kept; every list has an empty state; every screen works at 390 px. Screenshots of `/gallery` at 390, 768 and 1280 px in both themes are compared in CI.
- Copy: sentence case; say what a thing is or does, never why it was designed that way; status words ("Running", "Waiting for you", "Failed", "Done", "Staged"), never first person; errors say what failed and what to do next.
- Comments are one line explaining a non-obvious why.
