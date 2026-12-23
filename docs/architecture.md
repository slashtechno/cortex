# Architecture

## Workspaces

| Workspace | Runs as | Job |
|---|---|---|
| `shared/` | library | Event types, the reducer and view, API types, the box protocol. No I/O. |
| `core/` | `core` container | Store, loop, gate, scheduler, API, the browser, and the front: the web app, `/api` and the route from a `p<port>` hostname to that port in the box. Trusted; holds the vault. |
| `box/` | `box` container | Daemon for files, commands and jobs over `/work`. Untrusted. |
| `web/` | built into the image | The single-page app, which core serves. |

`shared` imports nothing from the repo; `web` and `box` import only `shared`.

## Core modules

Each folder in `core/src/` has one job; `core/test/boundaries.test.ts` enforces which may import which.

| Folder | Job |
|---|---|
| `store/` | The database, migrations, the event log and typed row functions. The only place with SQL. |
| `ports/` | Interfaces for everything outside: `ModelProvider`, `Reviewer`, `Box`, `Connections`, `Web`, `Browser`, `Link`, `Notifier`, `SkillFiles`, `Tailnet`. |
| `adapters/<name>/` | One implementation per port: `ollama`, `aiSdk`, `decision` (the reviewer, through Ollama's decision endpoint), `boxHttp`, `mcp`, `mail`, `calendar`, `web`, `browser`, `webPush`, `skillsDir`, `tailscale`, and `fake` for tests. |
| `net/` | The address check, the egress proxy, guarded fetch and HTML read as text, shared by adapters that reach user-chosen addresses. |
| `tasks/` | `submit`: record an input and queue a run. Work starts only here. |
| `runner/` | Claims queued runs and drives the loop; stop, resume, approve and deny, edit-and-retry, compaction. |
| `loop/` | Runs one claimed run: context, model step, tools through the gate, events. |
| `link/` | The connection a program on another device keeps to core: its first message, reconnects, requests. Knows nothing of what is asked. |
| `userBrowser/` | The user's own browser: which one a task uses, the sites that wait for the user, its tool. |
| `gate/` | Mode, rules, the command reader and the reviewer; returns run, ask, stage or deny. |
| `tools/` | One file per built-in tool. |
| `jobs/`, `schedules/`, `notes/` | Background jobs and their notices; the schedule tick; memory. |
| `sources/` | What a watch reads: whether a tool call may be a source, and its read through the gate. |
| `lifecycle/` | Delete, the reconciler, Trash, retention, backups, storage sizes. |
| `projects/`, `apps/`, `access/` | Projects; apps and the addresses of ports; the Tailscale sidecar. |
| `vault/`, `auth/`, `settings/`, `models/`, `connections/`, `push/`, `system/` | Secrets; sign-in and two-factor; typed settings; providers; connections (MCP servers, mail accounts, calendar links; one `Connections` port, the adapter chosen by the address: `http(s)`, `imaps` or `webcal`; a connected browser is a row with a `browser:` address and no adapter); Web Push; version and About. |
| `http/` | Routes and the live stream. Routes only translate. |
| `wire.ts` | Builds the modules around a store and ports; shared by `main.ts` and tests. |
| `main.ts` | The composition root: the only file that imports adapters. |

## Data

Every durable thing is a row in `cortex.db` whose foreign keys cascade from one `home` row, so deleting a project or task removes everything it owns. `core/test/schema.test.ts` checks the chain with no hand-kept list.

Files are not rows: project and task folders under `/work/projects/<slug>/`, job logs under `.cortex/jobs/`, long tool output under `.cortex/out/`, and `.trash/`. The reconciler, run at boot, on a tick and after each delete, removes processes and folders that no row owns. An upload from the web app streams through core to the box (`PUT /api/files/raw`, up to `uploadMb` in Settings, Limits, counted as the bytes arrive) and lands only inside a project's `shared` folder or a task's folder; move and copy keep to the same folders.

An app is a job kept running under a name and a port (`bash` with `name` and `port`, or Keep as app in Tasks) until it is stopped or deleted; it restarts when it exits and dies with its task. A task replaces its own app by starting the same name again, and `job` starts, stops or deletes any task's app by name through the gate (kind `app`). Tasks, Apps acts on several at once (`POST /apps/bulk`, `bulkApps` in `core/src/jobs/apps.ts`).

Skills are folders in core's skills volume, each with a `SKILL.md` (frontmatter `name` and `description`) and any other files; the box reads them at `/work/skills`. A task lists every skill's name and description in its system text and reads a file when it needs it; a change reaches a running task at its next turn, as a `context.updated` event after the conversation, so the prefix stays byte-stable. The agent suggests one with `skill_write`, with any other text files, as a `skill_suggestions` row (`core/src/skills/`) outside the box's mount; keeping it under Settings, Skills writes the whole folder in one step (`install`), replacing a skill of that name and its files. Keep sends what the user read, so a newer suggestion of that name is refused. Settings, Skills lists, edits, adds and removes them without asking; a removed skill is deleted, not moved to Trash, and backups keep earlier copies.

## The user's own browser

```
agent-browser ─ CDP, loopback ─ relay (adapters/browser/relay.ts) ─ link ─ wss ─ Cortex tab (extension/src/page.ts) ─ extension worker ─ chrome.debugger ─ tab
```

`agentBrowser` drives both browsers. For the user's, it attaches to a relay that looks like a Chrome with only that task's tabs. A script the extension puts in an open Cortex tab dials core, so core needs no way in to the user's computer and the connection carries the user's sign-in; the worker's own socket would carry no cookies, and a sign-in proxy would refuse it. A Web Lock picks one tab, and the next takes over when it closes. The extension checks each command against the sites the user allows, which it keeps itself (`extension/src/sites.ts`), since Chrome's `debugger` permission does not limit an extension to hosts. It also keeps the tab group, whose tabs are the only ones a task can reach (`extension/src/tabs.ts`). It tells core the list, which core holds only in memory to know when to ask; core tells it which sites tasks wait for, and a waiting step goes on once its site is allowed. A step waits while the browser is offline if the task has a page there, and otherwise fails after a few seconds, since the extension may be gone; one cut off is never repeated: it is reported as "may or may not have happened".

## The event log

Every change to a task is an event appended to its log: messages, tool calls and their gate decisions, results, settled approvals, run starts and ends. Every reason a task runs is an input appended through `core/src/tasks/`: the user's message through `submit`, a job ending, a child finishing, another task's message or a schedule through `notify`.

One reducer in `shared/src/view.ts` folds the log into the task view. The server snapshot, the live stream and the web app all use it, so they cannot disagree. Streaming text is never stored; a reconnect gets a snapshot with the current partial text.

## Runs and durability

- A run is claimed with the boot's id. On restart, core takes over runs another boot left behind.
- A run has no step limit unless `maxSteps` (Settings, Limits) sets one. It stops when its last 5 steps made the same calls and got the same results.
- Before a tool runs, `tool.started` is appended. A call cut off by a crash runs again only if its tool declares `replay: "safe"`; otherwise it is recorded as "may have run".
- A call that asks parks the run with nothing held in memory. Approving it re-queues the run, which executes the stored call before its next model step.
- `cortex.db` is held with an exclusive lock: one core per data folder.
- Compaction appends a `context.set` whose summary replaces the history before `keepFrom`. Compact in the task menu or the context meter summarizes everything before the latest user message. The loop compacts on its own before a step whose request would pass `compactAt` percent of the model's window (Settings, Limits; 80 recommended), and once when the server refuses a request as too long; it may then cut inside a long turn, keeping the latest step and the user's latest message word for word. It never compacts twice without a step in between, which the log alone decides, so a takeover cannot loop; a request still too long ends the run with an error.
- A tool result enters the log at most `resultShare` percent of the model's window long (Settings, Limits; 25 recommended; `core/src/loop/cap.ts`, applied in `runTool` for runs and staged applies alike). A longer one keeps its start and a note naming `.cortex/out/<execution>.txt` in the task folder, which holds all of it with lines wrapped at 2,000 characters.
- `read` returns whole lines up to that limit and names the offset to continue from, so a page is never cut. A line longer than one page is cut into pieces of 2,000 bytes that each count as a line, and the result says so. The box streams the file and returns one page (`lines` in the box protocol, `shared/src/lines.ts`), so a file of any size pages the same way.
- `run.started` records the model's window (the length the provider lists; on an Ollama server the provider's context window capped by that length, else the window `/api/ps` reports it loaded with; else `hostedWindow` in Settings, Limits, which a model not loaded yet also gets); the view's `window` holds it with the latest request's input tokens, which the context meter shows.

## Home and schedules

- Home is derived from tasks, never stored (`core/src/http/home.ts`), so it cannot disagree with them: Needs you is the waiting actions, failed runs and failing schedules; Updates is the last reply of each scheduled run, minus quiet and unfinished ones.
- A schedule is a row in `schedules`; each fire creates a `scheduled` task (`dispatch` in `core/src/schedules/index.ts`), except a one-off follow-up, which sends its target task a notice. A source with no instruction lists its matches and runs no model. Its tasks run in the schedule's `mode`; one the agent creates is a suggestion, paused until the user starts it.
- A reply of only `NOTHING_TO_REPORT` (any case or spacing, as small models write it) is quiet: no update, no notification.
- A scheduled task stays out of the task lists until the user writes in it (`userWrote`), and retention deletes it after `runDays` if they never do, so unattended runs do not bury the user's own tasks.
- Unattended runs hold what would ask as `stage` actions; what the mode lets run, runs. Held and asked calls settle through one path (`runner.decide`), and a user message expires held ones, so the checklist is always the calls since the user last wrote.
- A held mail move names its message from the same connection's earlier search result; the adapter writes those lines (`shared/src/mailLine.ts`) with `|` and newlines collapsed, so a message cannot forge one.
- One time zone, Settings, General, else the server's, else UTC, places cron schedules and every time shown or sent to the model; changing it moves each cron schedule's next run.
## Memory

Notes are rows the user wrote or kept from a task's suggestion (`kept_at`); a suggestion loads nowhere. A task loads Home's and its project's notes into its prefix, and a running task gets changed ones at its next turn: instructions first, then the newest facts, within 6% of the model's window (at least 250 tokens, at most `memoryTokens` in Settings, Limits); the rest are found with `memory_search`. Settings, Memory deletes a note at once and offers Undo, which adds it back with its origin and source.

## Task search

`chat_docs` holds every user message and final reply, copied from the log by triggers, so edit-and-retry and deleting a task remove them too. One search (`core/src/search/`) serves the palette (Cmd/Ctrl+K), which also lists the projects whose names hold the query and opens one under Tasks, By project; the composer's @ picker, which inserts a Markdown link `[title](/t/<id>)`; and the `search_tasks` tool, scoped to everywhere, the task's own project (`this`) or a project it names, the words `this` and `all` winning over a project so named: stemmed words (FTS5 `porter`), trigrams for substrings and near spellings (FTS5 `trigram`) and titles each give their best document per task, and reciprocal rank fusion orders the tasks. Projects list Home first, then by their latest task. `read_task` pages a task's log, folded by the reducer, within one tool result: messages and final replies with a step count per turn, or with `steps` every call and its output; a `#<seq>` link opens it at the turn holding that event, and a compaction's summary points to it. A link `/t/<id>#<seq>` opens a task at that entry in the web app.

With a search model (Settings, Models, Search: any model listed with the `embedding` capability), meaning is a fourth list. `chat_vectors` holds one unit vector per document, keyed by provider and model; choosing another model drops the old vectors. A tick embeds the newest documents while no run or compaction is live, one context window of text per call, and stops between calls when a run starts. A batch the model refuses is retried one document at a time, and a document it still refuses gets an empty vector, so one never blocks the rest; when the model refuses everything, the error shows under Search and the tick waits a minute. A query is embedded on demand, also during a run, so the search model may be loaded beside the chat model; when it does not answer within the model-listing timeout, the search uses words alone. Ranking is the dot product over every vector in scope, with no similarity cutoff, so any query returns its nearest tasks; a hit found only this way says "close in meaning".

## Images

- Files sent with a message (paperclip, paste or drop onto the composer) are uploaded into the task's folder; the message names them in its text and in `message.user`'s `attachments`. A message carries at most 50, refused before any upload. A retry after a failure uploads no file twice and sends under the same request id, so the server counts one message.
- The log holds only names. Before each request the loop reads the images (PNG, JPEG, WebP, GIF) through the box (`core/src/tools/image.ts`) and sends them as image parts: `image_url` data URLs on OpenAI-compatible servers, `images` on Ollama. Anything over 1568 px on its longest side, and every WebP or GIF, is scaled and re-encoded with `Bun.Image`; files over 64 MB or 64 megapixels are not read.
- `read` of an image returns its format and size; the image follows the step's tool results as a user message, since tool results cannot carry images on every server.
- Only a model whose server lists the `vision` capability gets images. Any other model, or a file that is gone, gets a line in place of each image.
- The user's latest message keeps its images for the whole turn; any other image is sent until a step has looked at it (`readSeq`), then named by path (`shownImage`), so a task that reads many screenshots does not resend them all. A server's 413 sends the step once more with its images named, after an `oversize` notice the task shows.
- Each image counts about 1,600 tokens toward the context estimate. Compaction names the images it summarizes, and the summary lists them so they can be read again.

## One live connection

Each tab keeps one server-sent event stream (`/api/stream`): row changes for list screens and, when a task is open, its snapshot, events and streaming text. One connection per tab matters because a plain HTTP/1.1 install allows six per host.

## The front

Core serves everything on one port (`core/src/http/front.ts`): the web app and `/api` on Cortex's own hostnames (localhost, IP addresses, the tailnet name and `CORTEX_URL`'s names), and a port in the box under its own name, proxied with Cortex's cookies removed, WebSockets included. A port's name is `p<port>` below `localhost` or an sslip.io address, or a site's apps template (`core/src/apps/hosts.ts`, which also maps each name back to the Cortex it signs in at); any other hostname is a 404. The app gate (`core/src/apps/gate.ts`) lets a port's request through only with the app's own cookie, which a ticket from Cortex's origin sets, or for the trusted proxy's owner (`CORTEX_PROXY`, `CORTEX_PROXY_USER`, read in `core/src/access/env.ts`). With the Tailscale sidecar, core opens one more listener for the sidecar's HTTPS (Cortex only); the sidecar's tailnet app port reaches the main one.

One image runs as `cortex core` or `cortex box` (`scripts/cortex.sh`).

## Extending

- **A built-in tool**: one file in `core/src/tools/` with `defineTool` (`name`, `description`, `schema`, `gate`, `run`), added to `builtinTools()` in `core/src/tools/index.ts`. `gate` returns what the gate weighs (`shell`, `write`, `always`, `browser`, `site`, `address`, `connection`) or null for a read. Run `bun run docs:gen`.
- **A program on another device** (the user's browser now; a desktop or phone later): it dials `/api/link` with the user's sign-in, keeps what the user allows on that device, and gets a driver behind a port and a tool of its own, as `adapters/browser/user.ts` and `userBrowser/` do. `link/` does not change.
- **A port**: an interface in `core/src/ports/`, an adapter in `core/src/adapters/<name>/`, a fake in `core/src/adapters/fake/`, wiring in `wire.ts` and `main.ts`, and an entry in the boundaries test.
- **A schema change**: a new dbmate migration in `core/src/store/migrations/`; never edit an applied one. The schema test checks cascades.
- **An environment variable**: describe each new one in `scripts/reference.ts`; `docs:check` fails otherwise.

## Design decisions

- One concept, one table: `tasks` (with a `kind`) holds the user's tasks (kind `chat`), scheduled runs and child tasks; `actions` holds both asked and held calls, so one decide path settles both; `jobs` holds background jobs and apps (`keep` and a `name`); `notes` holds instructions and facts; settings are columns on `home`; a signed-in browser and its push subscription are one `devices` row.
- Models are provider-agnostic: the model port has `list`, `stream` and `object`. A server-specific option (Ollama's `num_ctx` and `keep_alive`) lives on the provider row and is read only by its adapter. Pickers offer only models whose server reports the capabilities a role needs; a server that reports none is always offered.
- The prompt prefix is byte-stable and append-only, so local servers reuse their cache: `context.set` is the only way it changes: its system text is fixed when the task starts, and a run appends a new one only when the tools changed. It holds no time: every input from the log starts with its event's time in UTC, and each request's last message ends with the time now on the user's clock, so a long task reads the time it is in rather than the time its prefix was written.
- No text reaches a prompt prefix without a user tap: `remember` and `skill_write` save suggestions that no task loads or finds until the user keeps them (`notes.kept_at`, `skill_suggestions`), and `forget` always asks. Notes and task search use SQLite FTS5; task search adds embeddings only when a search model is set.
- The schedule tick sets `next_at` before it reads, so a schedule that slept through many slots fires once. A source's items are the list a connection tool returns as items (each mail message, each calendar occurrence, by id), else each element of a JSON list, else the whole output as one item that changes with its text (`itemsOf`). A watch's noticing pass is one `object()` call per new item that surfaces or skips it; all skips means no run.
- Updates are `git pull` and a rebuild; there is no self-update, since that needs the Docker socket.
- The UI is the Logbook: a margin and a rail hold state, content sits in one column, and a box means something waits on you. IBM Plex Sans for prose and IBM Plex Mono for anything measured or executable; one amber signal for waiting, red and green only on glyphs and rails. Each state is a rail, a lucide glyph, a word and a color. Tokens are in `web/src/styles.css`; motion animates only `transform` and `opacity`. React with Base UI, Tailwind, React Router and TanStack Query. UI state that should survive a reload or going back (a draft, folded projects, open folders, Hide steps) is a key in `web/src/lib/stored.ts`: per tab, or per device when it is a preference; the task's side panel is in the URL.
