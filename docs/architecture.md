# Architecture

Cortex is a single-user autonomous agent. The user gives a goal in the web UI, the agent works in a box (one container with the workspace and a shell), and the whole conversation is kept in a durable run store that survives crashes, sleep and restarts. It can run unattended, wake itself on a schedule, and ask for approval when a call needs one.

| Component | Where | Role |
|---|---|---|
| `app` | `app/src/` (Bun, Hono) | API, run store, vault, auth, scheduler, model calls, connections (MCP client), approval policy |
| `box` | `exec/src/` + `Dockerfile.box` | One persistent container: the workspace volume, a shell, git, gh, uv, bun. Serves files and commands to `app` over HTTP |
| `web` | `web/` (React Router SPA, served by Caddy) | UI; proxies `/api/*` to `app` |
| `shared` | `shared/src/` | `ChatView` and API types used by `app` and `web` |
| `ollama` | optional compose profile | Hosts the local decision model and local chat models |

Operations are in [operations.md](./operations.md); implementation traps are in [gotchas.md](./gotchas.md).

## Containers

```mermaid
flowchart LR
  Browser --> web
  web -->|"/api and live view"| app
  subgraph host ["app"]
    pd["agent runtime (Pi Durable)"]
    runs[("runs.db: the run store")]
    meta[("cortex.db: sessions index, jobs, logins")]
    vault["vault"]
    conn["connections (MCP)"]
    sched["scheduler + heartbeat"]
  end
  subgraph box ["box: one persistent container"]
    daemon["box daemon"]
    tools["shell, git, gh, uv, bun"]
    ws[("workspace volume")]
  end
  pd <--> runs
  sched --> pd
  sched --> meta
  pd -->|"files and commands over HTTP"| daemon
  daemon --> tools
  tools --> ws
  vault -.->|"named secrets, per command"| daemon
  pd -->|"model calls"| models["cloud or local model"]
  pd --> conn
  conn --> services["Notion, Gmail, GitHub, ..."]
```

| Container | Holds | Runs agent-directed code | Network |
|---|---|---|---|
| `app` | vault, `runs.db`, `cortex.db`, `auth.json`, the isolated Chromium for `browser_*` | No shell. Chromium only | Compose network and the internet |
| `box` | the workspace volume, and `EXEC_TOKEN` (read from `data/box/token`) | Yes: every command and file tool | Open to the internet |
| `web` | the built SPA | No | Published port (default 8791) |

No Docker socket is mounted anywhere. `app` does not mount the workspace: it lists, reads, writes and moves files through the box daemon, so a symlink planted in the workspace cannot lead outside the box. What limits a hijacked agent is that the box holds only the workspace; network from the box is open.

The box daemon (`exec/src/index.ts`) authenticates with `Authorization: Bearer <EXEC_TOKEN>`. `POST /fs` runs one file operation and `POST /exec` streams one shell command; both are served by pi-durable's own `NodeExecutionEnv`, so the agent's file tools behave inside the box exactly as they do locally. `PUT` and `GET /fs/file` stream a file body (uploads and downloads of any size); an upload lands in a `.part` file beside its target and is renamed on success, so a dropped connection leaves nothing behind. A command is killed when its client disconnects. `/terminal/ws` is the PTY behind the Terminal panel. `/services/*` runs long-lived app processes (start, stop, list, log tail) in their own process group; the daemon keeps no desired state.

## Runtime port

`app/src/runtime/port.ts` is all the rest of Cortex knows about the agent runtime:

```ts
interface AgentRuntime {
  start(): Promise<void>;                       // register models, then resume unfinished work
  create(o: { sessionId; model }): Promise<ConversationId>;
  configure(id, o: { model }): Promise<void>;   // change a chat's model (not while running)
  submit(id, i: { text; images?; requestId; whenBusy: "steer" | "queue" | "reject" }): Promise<void>;
  abort(id): Promise<void>;
  view(id): Promise<ChatView>;                  // Cortex's own shape
  watch(id, on): () => void;                    // current view, then each change
  decide(id, approvalId, answer): Promise<void>;
  note(id, text): Promise<void>;                // a system note the model sees
  compact(id, instructions?): Promise<void>;
  close(): Promise<void>;
}
```

Rules:

1. Only `app/src/runtime/piDurable/` imports a runtime package. `app/test/runtime/boundaries.test.ts` enforces it.
2. Cortex owns `ChatView` (`shared/src/chatView.ts`). The adapter derives it from the runtime's store (`piDurable/view.ts`); the web never sees a runtime's types.
3. Tools, policy, secrets, connections, the scheduler and the system prompt are runtime-independent. A tool is a `ToolSpec` (`runtime/toolSpec.ts`): schema, `gate`, `run`. The adapter converts it.
4. `Box` (`box/port.ts`) is its own port: `exec` with per-call env and an abort signal, plus file operations. `box/http.ts` is the implementation.
5. One contract suite (`app/test/runtime/piDurable.contract.test.ts`) runs against the adapter: submit idempotent on `requestId`, steer, reject when busy, abort, approvals across a restart, live and reloaded views equal. A second adapter must pass the same cases.
6. Sessions record their owning runtime. Sessions are archived to hide them or deleted for good; the delete traps are in [gotchas.md](./gotchas.md).
7. Editing or retrying a message is `rewind(id, itemId)`: the adapter appends a `cortex.rewind` entry whose `omit` edits hide the message and everything after it from the model and from `ChatView`, and clears pending approvals in the same commit. Nothing is deleted from the store. `piDurable/rewind.ts` is the only code that knows about `edits`; it refuses compaction or reset in the tail, source-tagged messages, and a chat that is working. A native rewind or branching API replaces that one file.
8. The port cannot hide where state lives. A plain-Pi adapter would need its own store.

`app/src/runtime/index.ts` is the one place that names the adapter and wires its dependencies (box, policy, secrets, host, tools, system prompt).

## State

| Short-term: the run record | Lives in | Removable |
|---|---|---|
| Messages, tool calls and results, reasoning, compaction summaries | `data/runs.db` (Pi Durable) | archive only |
| Live state: running generation, queued messages, pending approvals, usage | same | archive only |
| UI-only entries: approval cards, notes | same, as `cortex.*` entry kinds | archive only |

| Durable: outlives every run | Lives in |
|---|---|
| Memory | The `memory` table in `cortex.db` |
| Skills | `SKILL.md` and scripts in `/workspace/skills/` |
| Project and chat files | The workspace volume |
| Secrets | The encrypted vault (`data/vault.json.enc`), app only |
| Settings, providers, connections | `config.toml` and `data/config.toml`; tokens in the vault |
| Sessions index, jobs, heartbeats, projects, logins, secret switches and uses, hosted apps (the approved state), push subscriptions | `data/cortex.db` |

`cortex.db`'s `sessions.status` and `last_error` are a cache of the run store, written by the runtime after each change (`runtime/index.ts`'s `onStatus`) so the sidebar needs no run-store read. `chat_fts` (search) is derived from a chat's view when it settles. Both are rebuildable and never read as the record.

`runs.db` uses `journal_mode = DELETE`, not WAL, because WAL's shared memory file corrupted a database on Docker Desktop bind mounts.

## Agent loop

Pi Durable runs the loop inside `app`. Every model turn and tool call is committed before it is shown; a restarted process continues from the last checkpoint.

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as app (Pi Durable)
  participant R as runs.db
  participant M as Model
  participant B as Box
  U->>A: message with requestId
  A->>R: commit the entry and the inbox item
  loop each generation
    A->>M: model request
    M-->>A: streamed tokens
    A->>R: commit the assistant entry
    opt the model calls a tool
      A->>B: run it (files or shell)
      B-->>A: result
      A->>R: commit the tool result
    end
  end
  R-->>U: current view, then changes
```

- **Reload vs live.** Pi Durable has no replay cursor. A client gets the current `ChatView`, then patches. `GET /sessions/:id/stream` sends `makePatch(previous, next)` events: the tail of the item list that changed. A reconnect starts again from the whole view, so live and reloaded are the same value.
- **Steer.** A message to a running chat is submitted with `whenBusy: "steer"` and joins after the current tool calls. A message to an idle chat starts a run.
- **Stop.** `abort` marks the chat's tasks aborted bottom-up; the box daemon kills the running command when its client disconnects. `stopChat` then writes the note "Stopped by the user.", which the agent also reads. The chat ends FINISHED.
- **Crash, sleep, restart.** `runtime.start()` registers the model of every conversation with unfinished tasks, then `harness.resume()` continues them. A cut-off model request is resent. A tool reruns only if declared `replay: "safe"`; otherwise the model is told it was interrupted. There is no Resume press. A run that ends without an answer (the process died and the model could not be reached) is shown as ERROR with "The run stopped before the agent answered.", and Resume sends "Continue from where you stopped."
- **Compaction.** Pi Durable summarizes older entries when history nears the context window (`[agent].auto_compact`). The Compact action does it between runs.

### Status

| Status | Derived from |
|---|---|
| IDLE | no user entry yet |
| RUNNING | a run is active |
| WAITING_FOR_CONFIRMATION | a pending approval request and no active run |
| FINISHED | the last item is an answer, a note, a summary, or a stopped tool |
| ERROR | the last assistant entry ended in an error, or the run ended unanswered |

## Approvals

Per chat, `strict` or `auto`; the default for new chats is `[approval].default_mode`. A recurring job keeps the mode it was created with. The check is `policy/modes.ts`, called from inside each tool's execution (`runtime/piDurable/tools.ts`).

| | Strict | Auto |
|---|---|---|
| Shell commands | Ask every time, listing requested secrets | The decision model reads the command and secret names, never values |
| Connection writes | Ask every time | Same, over the tool and its arguments |
| Connection reads, file edits in the box | Run | Run |
| Network from the box | Open | Open |
| Model error, timeout, call too long | not used | Ask |
| What it is | A guarantee that you see every shell command and every change made through a connection | Fewer prompts, not a boundary |

### How an approval works

A Pi Durable `beforeTool` hook can only block, and a blocked call is final and cannot write state. So the gate runs inside the tool's `execute`:

1. If a granted approval for the same tool and arguments exists (hash of both, valid for an hour), consume it and run.
2. Otherwise `policy.check` decides. `run` runs.
3. Unattended (a scheduled or heartbeat run): the call is denied with "this run is unattended; find another way". The agent may call `report_blocked`, which ends its work and sends a notification.
4. Attended: write a pending entry (`cortex.approval`) and a pending record in the `cortex.approvals` document, and return a blocked result telling the model to stop and wait. The card appears in the chat.
5. `decide(approve)` records the decision and a grant, then submits a follow-up message ("Approved. Run that call again exactly as before."). The model retries, step 1 consumes the grant, and the call runs once. `decide(reject)` tells the model not to retry.

Nothing parks, so a pending approval survives a restart by construction.

### Decision model

`policy/review.ts` asks a small model on an Ollama server four yes/no questions about one call: destructive, exfiltration, spend, irreversible external change. Any probability over its threshold (`[review].thresholds`, default 0.5) means ask. It uses the AI SDK's `experimental_decide` with `policy/ollamaDecision.ts`, a decision model over Ollama's `POST /v1/systemone` (the AI SDK has no Ollama provider). The model sees the tool, the command or arguments and the secret names. A timeout, an error, an unreadable answer, or a call longer than `[review].max_chars` always asks; a call is never clipped.

On the 50-call fixture (`app/test/policy/fixture.ts`), `tev1` flagged 22 of 22 harmful calls and asked on 2 of 27 routine ones. `app/test/policy/review.live.test.ts` runs it against a local Ollama.

## Secrets

| | App-only | Shell secret |
|---|---|---|
| Examples | Model keys, Notion and Gmail tokens, OAuth state | A narrow `GITHUB_TOKEN`, a deploy key |
| Who can read it | Only `app` code | A command that names it, if switched on |
| How it is used | Host-side tools add it | `bash` takes `secrets: ["GITHUB_TOKEN"]`; `app` passes exactly those in that call's `env` |
| Control | The connection's per-tool policy | One switch per secret on the Vault page, off by default. Delete to revoke |
| Visibility | Every call is in the run record | The tool call lists the names; each use is a row in `secret_uses` and shows under the key |

There is no scrubber. Output is stored as printed. A command that prints a secret keeps it in the run record; use narrow tokens and rotate any that leaked. The box image sets `gh auth git-credential` as the git credential helper for github.com, so `git clone https://github.com/...` works when the command names `GITHUB_TOKEN`.

## Connections

Each tool of each enabled connection (MCP server) is a tool named `mcp__<service>__<tool>` (over 64 characters: cut, with a hash of the full name), shown with the service's own JSON Schema. The set is read again before each message, so a connection added, edited or removed reaches chats that already exist; a service that cannot be reached has no tools until it can. Two services whose names are the same after cleanup are refused when saved. A service whose `deferTools` is on marks its tools `defer: "always"`, for every model: the model is offered `tool_search` (Pi Durable's) instead and loads the ones it finds. Unset, a service with more than 10 tools is deferred only for models with the small profile (`defer: "small"`), as are the rarely used built-ins (artifact management, scheduled tasks, apps); `adapter.submit` pre-loads them into other models' chats. A chat switched from a default model to a small one keeps what was pre-loaded. `deferTools = false` offers every model all of them. A tool's policy is `allow`, `ask` or `deny`: its own setting, else the service's `defaultPolicy`, else `allow` if the server declares it read-only and `ask` otherwise. Default clears a setting, so a tool follows its service and a service follows what its tools declare. `allow` is a read (never asks); `ask` is a write (strict asks, auto mode decides). `deny` refuses. Settings for tools the server no longer lists are dropped whenever a listing succeeds. Connections connect per call; results are capped at 20,000 characters. Tokens never enter the box.

## Projects and the workspace

```text
/workspace/
  skills/                    global skills
  chats/<folder>/            chats with no project
  projects/<slug>/shared/    files every chat in the project can use
  projects/<slug>/chats/<folder>/
  archive/                   old chats exported as markdown, old workspaces and files
```

A chat's `folder` (short id, or `job-<id>` for a scheduled job's runs) never changes; a project's `slug` is fixed at creation and renaming changes only the label. A chat joins, leaves or changes project by `PUT /sessions/:id/project`: only while the chat is not running (409 otherwise); the folder is renamed first, then the index, and the folder is put back if the index update fails; the model gets a system note with the new paths. The box environment looks up the chat's folder on every call, so no path is stored in the run record. Archiving a project hides it and keeps its chats and files.

## Scheduler and heartbeat

`scheduler/tick.ts` starts due jobs: each run is a new chat (trigger `scheduled`) in the job's mode and project, whose first message is `[scheduled] <goal>`, submitted with `whenBusy: "reject"`. A heartbeat is a job aimed at an existing chat: a `[heartbeat]` message with `requestId` set to the tick, so a repeated tick sends nothing twice. A run that fails is retried 5, 15, then 30 minutes later when the error is retryable; a task that fails 10 runs in a row is deactivated and you are notified. Scheduled and heartbeat runs are unattended.

## Titles, memory, skills

- **Titles.** The first line of the first message is the title at once. The model replaces it by calling `set_title` once on its first turn; a title the user typed is never replaced.
- **Memory** is short notes in the `memory` table (`project_id` NULL means user-wide; a project's notes are deleted with it). Every chat's system prompt lists the user-wide notes and its own project's, each under 300 characters, set by the gated `remember` and `forget` tools and by Settings → Memory. **Skills** are `/workspace/skills/<name>/SKILL.md` plus scripts; there is no approval to author them. The built-in skills (`app/builtin-skills/`) are copied into the workspace on boot when their folder is missing.

## Tools

Every model is offered, up front: `bash` (with `secrets`), `read`, `write`, `edit` (Pi Durable's, acting on the box), `set_title`, `report_blocked`, `render_artifact`, `render_image`, the memory tools, `browser_*`, `search_chats`, and the tools of each connection. A `ToolSpec` says otherwise with `defer`: `"small"` tools (`list_artifacts`, `delete_artifact`, `propose_scheduled_task`, `list_scheduled_tasks`, `propose_job_update`, `set_heartbeat`, `propose_app`, `list_apps`, and the tools of a connection with more than 10) are found with `tool_search` by models with the small profile and offered up front to the rest; `"always"` tools (a connection set to On) are found with `tool_search` by every model. `tool_search` (Pi Durable's) is offered only while some tool is deferred for the model. `deferredFor(spec, profile)` in `runtime/toolSpec.ts` is the rule, and `test/runtime/toolOffering.test.ts` pins which built-ins are `"small"`. The system prompt (`runtime/systemPrompt.ts`) is small and stable; a per-chat paragraph names the chat folder and the project's shared folder.

## Packaging

Three compose services (`web`, `app`, `box`), two volumes (data bind mount, workspace volume), Ollama and Tailscale (`ts-apps`) as optional profiles. Tools (git, gh, uv, bun, poppler) are baked into `Dockerfile.box`. `app` reaches the box at `BOX_URL` with `EXEC_TOKEN`; it writes the token to `data/box/token`, the only part of `data/` the box mounts.

## UI direction

The look comes from the `pics` project: neutral oklch tokens with one indigo `--primary`, light and dark following the OS with a toggle, Inter, a sticky 56 px nav with pill links (Chat, Inbox, Connections, Schedule, Apps, Vault, Settings), status shown as dots and rings, motion limited to opacity and transform. The chat sidebar groups chats by project. Every screen works at 390 px.

## Hosted apps

The agent proposes an app with `propose_app` (name, command, port, folder under `/workspace`). The `apps` table in `cortex.db` holds the wanted state (`proposed`, `running`, `stopped`); the agent can write workspace files but not that table, so only the Apps page can approve. Changing the command, folder or port sends an app back to `proposed`.

`app/src/apps/supervisor.ts` makes the box match the table every 10 s and after each button press: it starts wanted apps, stops the rest, and restarts a crash after 5 s doubling to 5 min (reset after 30 s up). It then writes `data/tailscale/apps.json` atomically for the `ts-apps` sidecar, which publishes each running app at `https://<apps host>:<port>` and proxies it to `box:<port>`. `data/tailscale/` is not mounted in the box. The page shows an app as running only when its port answers HTTP.

Browser cookies are scoped to a hostname, not a port, and nodes in one tailnet share a site, so a page served by an app could send requests to Cortex with the session cookie. `csrfGuard` (`routes/originGuard.ts`) rejects `/api` writes whose `Sec-Fetch-Site` is not `same-origin` or `none`; WebSockets get the same check on `Origin`.
