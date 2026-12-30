# Architecture

## Workspaces

| Workspace | Runs as | Job |
|---|---|---|
| `shared/` | library | Event types, the reducer and view, API types, the box protocol. No I/O. |
| `core/` | `core` container | Store, loop, gate, scheduler, API, the browser, and the front: the web app, `/api` and the route from a `p<port>` hostname to that port in the box. Trusted; holds the vault. |
| `box/` | `box` container | Daemon for files, commands and jobs over `/work`. Untrusted. |
| `web/` | built into the image | The single-page app, which core serves. |
| `extension/` | the user's Chromium browser | Lets tasks work in the user's own browser. Built with the web app and downloaded from core. Keeps the allowed sites. |

`shared` imports nothing from the repo; the others import only `shared`.

## Core modules

Each folder in `core/src/` has one job; `core/test/boundaries.test.ts` enforces which may import which.

| Folder | Job |
|---|---|
| `store/` | The database, migrations, the event log and typed row functions. The only place with SQL. |
| `ports/` | Interfaces for everything outside: `ModelProvider`, `Reviewer`, `Box`, `Connections`, `Web`, `Browser`, `Link`, `Notifier`, `SkillFiles`, `Tailnet`. |
| `adapters/<name>/` | One implementation per port: `ollama`, `aiSdk`, `decision` (the reviewer, through Ollama's decision endpoint), `boxHttp`, `mcp`, `mail`, `calendar`, `web`, `browser`, `webPush`, `skillsDir`, `tailscale`, and `fake` for tests. |
| `net/` | The address check, the egress proxy, guarded fetch and HTML read as text, shared by adapters that reach user-chosen addresses. |
| `tasks/` | `submit` and `notify`: record an input and queue a run. Only edit-and-retry, in `runner/`, queues one elsewhere. |
| `runner/` | Claims queued runs and drives the loop; stop, takeover after a restart, approve and deny, edit-and-retry, compaction. |
| `loop/` | Runs one claimed run: context, model step, tools through the gate, events. |
| `link/` | The connection a program on another device keeps to core: its first message, reconnects, requests. Knows nothing of what is asked. |
| `userBrowser/` | The user's own browser: which one a task uses, the sites that wait for the user, its tool. |
| `browser/` | The live view of a task's browser: who holds control, and the pictures a viewer gets. |
| `gate/` | Mode, rules, the command reader and the reviewer; returns run, ask, stage or deny. |
| `tools/` | One file per built-in tool. |
| `jobs/`, `schedules/` | Background jobs and their notices; schedules and the tick that fires them. |
| `memories/`, `skills/`, `search/` | Memories; suggested and built-in skills; task search. |
| `sources/` | What a schedule reads: whether a tool call may be a source, and its read through the gate. |
| `lifecycle/` | Delete, the reconciler, Trash, retention, backups, storage sizes. |
| `projects/`, `apps/`, `access/` | Projects; apps and the addresses of ports; the Tailscale sidecar. |
| `vault/`, `auth/`, `settings/`, `models/`, `connections/`, `push/`, `system/` | Sealed keys and environment variables; sign-in and two-factor; typed settings; providers; connections (one port; the address picks the adapter: MCP, mail or calendar; a connected browser is a row with no adapter); Web Push; version and About. |
| `http/` | Routes and the live stream. Routes only translate. |
| `wire.ts` | Builds the modules around a store and ports; shared by `main.ts` and tests. |
| `main.ts` | The composition root: the only file that imports adapters. |

## Data

Every durable thing is a row in `cortex.db` whose foreign keys cascade from one `home` row, so deleting a project or task removes everything it owns. Apps are the exception: one stays until the user or a task deletes it. A deleted task or project leaves its apps running, and since an app needs a project for its environment variables, it then takes Uncategorized's (the project of tasks started without choosing one). `core/test/schema.test.ts` checks the chain with no hand-kept list.

Files are not rows: a project's shared files under `/work/projects/<slug>/`, tasks under `/work/tasks/<id>/`, apps under `/work/apps/<name>/`, job logs under `.cortex/jobs/`, long tool output under `.cortex/out/` and files a tool was given under `.cortex/files/` in the task's own folder, and `.trash/`. The reconciler, run at boot, on a tick and after each delete, removes processes and folders that no row owns. An upload streams through core to the box and lands only in the folder of a task or an app, or in a folder inside a project's.

**Apps and background commands.** Both are jobs; the difference is who they are for.

- **An app** is for the user: a name, with a port and an address of its own. Core picks the port and passes it as `PORT`, and no other app gets it while this one exists, so apps never meet on a port and an address stays the same. The command must listen there itself, so a start that nothing answers tells the agent, with the output. It has a folder of its own for its code and data, and runs there, so what it writes is kept with it. It restarts when it exits, until it is stopped or deleted. Its name is unique across Cortex and its folder belongs to no project, so it outlives both task and project, and its project only says which variables it gets when it starts. Deleting it moves the folder to Trash. Models are given the folder's absolute path (`Box.root`), since a relative one means another place from the app's own command. The reconciler leaves such a folder with no row alone, since the agent writes an app's files before starting it. Starting the same name again replaces it.
- **A background command** is for the agent to check on, such as a build or a test server. It shows as its command with no address, never restarts, and its end is told to its task.
- **Nothing outlives its command.** The box stops what a command left running (`server &`) before the job counts as ended, so a server started with `&` never runs on without a row. Only a process that both used setsid and cleared its environment is missed: it runs until the box restarts. `stopLeftovers` in `box/src/jobs.ts` is the one place.

**Skills.** A skill is a folder with a `SKILL.md` and any other text files, in core's skills volume; the box reads them at `/work/skills`. A task lists each skill's name and description and reads the file when it needs it. One the agent suggests is a row outside the box until the user keeps it. Keep sends what the user read, so a newer suggestion of that name is refused. **Built-in skills** (`core/src/skills/builtin/`) are written at start to `skills/.cortex/`, so an update replaces their text; the user only turns them on or off, and the database holds only those choices, so a new default reaches whoever made none. A skill of the user's by the same name is listed instead.

## The user's own browser

```
agent-browser ─ CDP, loopback ─ relay ─ link ─ wss ─ Cortex tab ─ extension worker ─ chrome.debugger ─ tab
```

- **One driver.** `agentBrowser` drives both browsers. For the user's, it attaches to a relay (`adapters/browser/relay.ts`) that looks like a Chrome with only that task's tabs.
- **The browser dials core,** through a script the extension puts in an open Cortex tab (`extension/src/page.ts`). Core needs no way in to the user's computer, and the connection carries the user's sign-in, which the worker's own socket would not. A Web Lock picks one tab; the next takes over when it closes.
- **The extension decides.** It keeps the allowed sites (`sites.ts`) and the tab group (`tabs.ts`) and checks both before each command, since Chrome's `debugger` permission is not limited to sites. Core holds the list only in memory, to know when to ask.
- **Marks are only drawn.** The border, label and cursor (`marks.ts`, `marksPage.ts`) take no clicks, follow the pointer agent-browser moves (`--human`), and are hidden from the task's screenshots.
- **The pane only watches.** agent-browser streams the page through the same relay. Core passes on no input for this browser, and starts no stream during a hand-over, since attaching would hold the user's own sign-in to the allowed sites.
- **Offline.** A step waits if the task already has a page there; otherwise it fails after a few seconds, since the extension may be gone. A step that is cut off is reported as "may or may not have happened" and never repeated.

## The event log

Every change to a task is an event appended to its log: messages, tool calls and their gate decisions, results, settled approvals, run starts and ends. Every reason a task runs is an input in its log. `core/src/tasks/` appends them: the user's message, or a parent's instructions to a child, through `submit`; a job ending, a child finishing, another task's message or a schedule through `notify`. Edit-and-retry replaces a message in the log and runs from there.

One reducer in `shared/src/view.ts` folds the log into the task view. The server snapshot, the live stream and the web app all use it, so they cannot disagree. Streaming text is never stored; a reconnect gets a snapshot with the current partial text.

## Runs and durability

- **Restarts.** `cortex.db` is held with an exclusive lock, one core per data folder, so every run found unfinished at start was left by a process that is gone. Core goes on with them before it answers requests.
- **Effects.** `tool.started` is appended before a tool runs. A call cut off by a crash runs again only if its tool declares `replay: "safe"`; otherwise it is recorded as "may have run".
- **Approvals.** A call that asks parks the run with nothing held in memory. Approving it re-queues the run, which executes the stored call before its next model step.
- **Ending.** A run has no step limit unless `maxSteps` sets one. It stops when its last steps keep making the same calls with the same results.
- **Compaction.** A `context.set` with a summary replaces the older history. The loop does it before a step that would pass `compactAt`, and once when the server refuses a request as too long. It never compacts twice without a step in between, which the log alone decides, so a takeover cannot loop.
- **Long results.** A result longer than `resultShare` of the model's window keeps its start and names a file in the task folder that holds all of it (`core/src/loop/cap.ts`). `read` pages by whole lines instead, so a file of any size works.
- **The window.** `run.started` records the model's context window, as the provider reports it, else `hostedWindow`. The context meter reads it from there.

The settings named here are in Settings, Limits ([reference](reference.md#limits)).

## Home and schedules

- **Home is derived from tasks** (`core/src/http/home.ts`), so it cannot disagree with them. The one stored part is `tasks.unseen_seq`, where in its log a task's newest unread result or failure is, since nothing else says what the user has seen. Any run that ends with something to say sets it, whatever started it, because core cannot tell whether anyone is watching; the page does, by clearing it up to what it showed while in view. A child's replies are its parent's, so only its failures count.
- **A schedule is a row that continues a task or starts a new one each time** (`target_task_id`, null for new). It continues the task it was set in unless told otherwise, because that is what a user and a model both expect of "check this every morning". The cost is a context that grows until compaction, and what earlier runs read stays in it; a new task each time has neither, and is an ordinary task in the lists. Nothing deletes those tasks, so a frequent check belongs in one task or behind a source, which starts a task only for what is new. A schedule with a source and no instruction lists what it found and runs no model.
- **One run at a time in a task.** A schedule due while its task works is read at the next step; one due while the task waits for an approval is read after the decision.
- **`next_at` moves on before the work starts,** so a schedule that slept through many slots fires once.
- **What a schedule counts as new:** the items a connection tool returns, else each element of a JSON list, else the whole output. With a filter, one short model call per new item decides whether to surface it.
- **Quiet runs.** A reply of only `NOTHING_TO_REPORT` is no update and no notification; the task shows "Nothing to report". A one-off without a source is a reminder, so it is not offered that reply.
- **Held and asked calls settle through one path** (`runner.decide`). A user message drops the held ones, so the checklist is always the calls since the user last wrote.
- **One time zone** places cron schedules and every time shown or sent to the model.

## Memories

Memories are rows the user wrote, or kept from a task's suggestion; a suggestion loads nowhere. A task loads Uncategorized's and its project's memories into its prefix, instructions first and then the newest facts, within `memoryTokens`. `search_memories` finds the rest, in every project. A suggestion is for the task's project; a task in Uncategorized must choose every task, so a memory about one piece of work does not sway the others. A running task gets changed memories at its next turn.

## Task search

One search (`core/src/search/`) serves the palette, the composer's @ picker and the `search_tasks` tool. `chat_docs` holds every user message and final reply, kept in step with the log by triggers.

- **Ranking.** Stemmed words, trigrams (substrings and near spellings) and titles each rank tasks, and reciprocal rank fusion merges the lists.
- **Meaning** is a fourth list once a search model is set. A tick embeds new documents while no run is live. If the model does not answer in time, search uses words alone.
- **Links.** `/t/<id>#<seq>` opens a task at that entry, in the web app and in `read_task`.

## Images

- Files sent with a message go to the task's folder, and the log holds only their names. The loop reads the images through the box before each request and scales large ones (`core/src/tools/image.ts`).
- Only a model whose server lists the `vision` capability gets images. Any other gets a line in place of each.
- The latest few images stay attached and older ones are named by path, so a task that reads many screenshots does not resend them all. The user's latest message keeps its images for the whole turn.

## One live connection

Each tab keeps one server-sent event stream (`/api/stream`): row changes for list screens and, when a task is open, its snapshot, events and streaming text. One connection per tab matters because a plain HTTP/1.1 install allows six per host.

## The front

Core serves everything on one port (`core/src/http/front.ts`) and routes by hostname:

- **Cortex's own names** (localhost, IP addresses, the tailnet name, `CORTEX_URL`) get the web app and `/api`.
- **A port's name** (`p<port>` below `localhost` or an sslip.io address, or the site's apps template) goes through the app gate (`core/src/apps/gate.ts`) to that port in the box. `core/src/apps/hosts.ts` makes and reads these names.
- **Any other name** is a 404.

With the Tailscale sidecar, core opens one more listener for its HTTPS. Funnel can open that to the internet, so its requests only ever reach Cortex itself, never an app. One image runs as `cortex core` or `cortex box` (`scripts/cortex.sh`).

## Extending

- **A built-in tool**: one file in `core/src/tools/` with `defineTool` (`name`, `description`, `schema`, `gate`, `run`), added to `builtinTools()` in `core/src/tools/index.ts`. `gate` returns what the gate weighs (`GateInput` in `core/src/gate/check.ts`), or null for a read; only `check.ts` decides what happens to each kind. A tool that changes something also gets its title and preview in `web/src/lib/` (`asks.ts`, `toolView.ts`). Tools for a thing the user can list, change and delete cover all of these, or their description says which only the user does. Run `bun run docs:gen`.
- **A program on another device** (the user's browser now; a desktop or phone later): it dials `/api/link` with the user's sign-in, keeps what the user allows on that device, and gets a driver behind a port and a tool of its own, as `adapters/browser/user.ts` and `userBrowser/` do. `link/` does not change.
- **A port**: an interface in `core/src/ports/`, an adapter in `core/src/adapters/<name>/`, a fake in `core/src/adapters/fake/`, wiring in `wire.ts` and `main.ts`, and an entry in the boundaries test.
- **A schema change**: a new dbmate migration in `core/src/store/migrations/`; never edit an applied one. A number below the last file's still applies, but on an existing database it runs after the later ones, so it must not depend on order. The schema test checks cascades.
- **A variable core or the box reads at start**: describe each new one in `scripts/reference.ts`; `docs:check` fails otherwise.

## Design decisions

- One concept, one table: `tasks` (with a `kind`) holds the user's tasks (kind `chat`) and child tasks; `actions` holds both asked and held calls, so one decide path settles both; `jobs` holds background jobs and apps (`keep` and a `name`); `memories` holds instructions and facts; settings are columns on `home`; a signed-in browser and its push subscription are one `devices` row.
- Models are provider-agnostic: the model port has `list`, `stream`, `object` and `embed`, and `loadedWindow` where the server can report it. A server-specific option (Ollama's `num_ctx` and `keep_alive`) lives on the provider row and is read only by its adapter. Pickers offer only models whose server reports the capabilities a role needs; a server that reports none is always offered.
- The prompt prefix is byte-stable, so local servers reuse their cache. Its system text is fixed when the task starts, and it holds no time ([gotchas](gotchas.md#log-and-loop)).
- No text a task wrote reaches a prompt prefix without a user tap: `remember` and `skill_write` save suggestions that no task loads or finds until the user keeps them (`memories.kept_at`, `skill_suggestions`). Memories and task search use SQLite FTS5; task search adds embeddings only when a search model is set.
- Updates are `git pull` and a rebuild; there is no self-update, since that needs the Docker socket.
- The UI is the Logbook: a margin and a rail hold state, content sits in one column, and a box means something waits on you. Each state is a rail, a lucide glyph, a word and a color; amber is only for waiting, red and green only for glyphs, words and rails. Tokens are in `web/src/styles.css`.
- State has one home each, and is read there rather than copied: what the server holds is a query, where the user is is the address, what several components share or must outlive one (a draft, folded projects, uploads) is a key in `web/src/lib/stored.ts`, and only what one component uses is its own state. A module's bookkeeping that nothing shows, such as the request id a retry sends again, stays in that module.
