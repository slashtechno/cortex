# Architecture

Cortex is a single-user autonomous agent.
The user gives a goal in the web UI, the agent calls tools, and every step is appended to one durable event log that the UI renders live over SSE.
The agent can run unattended, wake itself on a schedule, and leave processes running between turns.
It ships a small built-in toolset and grows the rest as skills the user reviews and approves ([extending.md](./extending.md)).

| Component | Where | Role |
|---|---|---|
| `app` | `app/src/` (Bun, Hono) | API, event log, vault, auth, scheduler, model calls, MCP client, egress proxy |
| `web` | `web/` (React Router SPA, served by Caddy) | UI; proxies `/api/*` to `app` |
| sandbox | `exec/` image, one container per active session | Runs agent shell commands; holds no secrets |
| `shared` | `shared/src/` | Event schemas and types used by `app` and `web` |

Operational detail is in [operations.md](./operations.md); implementation traps are in [gotchas.md](./gotchas.md).

## Containers and trust boundaries

```mermaid
flowchart LR
  Browser -->|":8103 one origin"| web["web (Caddy)"]
  web -->|"/api/*"| app
  subgraph app_box ["app: holds vault, event log, auth.json, Docker socket"]
    app["app :8102"]
    proxy["egress proxy :8105"]
  end
  app -->|"docker.sock: create/stop"| sandbox
  app -->|"exec RPC :8104"| sandbox
  subgraph net ["cortex-sandbox-net (Docker --internal, no route out)"]
    sandbox["cortex-sandbox-SESSION: no secrets, no data/ mount"]
  end
  sandbox -->|"http(s)_proxy"| proxy
  proxy -->|"allowlist + classifier"| Internet
  app -->|"model, MCP, http_request"| Internet
```

| Container | Holds | Runs agent-directed code | Network |
|---|---|---|---|
| `app` | vault, SQLite, session files, `auth.json` | Isolated Chromium for `browser_*` (`app/src/browser/agentBrowser.ts`); no shell | Bridge network and `cortex-sandbox-net` |
| `cortex-sandbox-<sessionId>` | `EXEC_TOKEN`, its own workspace folder and the shared folder from the workspace volume, [exec env vars](#vault-and-secrets) | Every `workspace_exec` and `spawn_process` | `cortex-sandbox-net` only |
| `web` | the built SPA | No | Serves static files, proxies `/api/*` to `app:8102` |

- Sandboxes are not compose services. `app/src/sandbox/manager.ts` creates one on a session's first shell call through the host Docker daemon and destroys it when the run ends, fails, or pauses for approval. The next shell call recreates it; files persist on the workspace volume. The volume root is never mounted: a sandbox gets `sessions/<id>` at `/workspace` and `shared` at `/workspace/shared`, so it cannot see another session's files. This needs Docker Engine 26 or newer (`volume-subpath`), and `app` creates both folders before `docker run`, which rejects a missing subpath. An `app` run on the host (development) binds the same two folders from `data/workspace` instead.
- `reconcileSandboxesOnBoot` removes containers a previous `app` process left behind, because `--rm` only fires on a clean stop. `ensureExecImage` builds `Dockerfile.exec` at boot (unawaited) or before the first sandbox if the image is missing.
- A sandbox runs as root. That is acceptable because it has no vault, no `data/` mount, and no route out except the egress proxy.
- `app` mounts the Docker socket, which makes code execution in `app` equivalent to host root. Code execution in `app` already exposes the vault, so the mount does not widen the worst case. Sandboxes cannot reach the socket.
- The isolated browser runs inside `app` because vault and trust decisions live there. It is the one place agent-directed browsing happens in `app`.
- `web` is separate from `app` so the browser talks to one origin and the session cookie is first-party.
- All backend routes mount under `/api` (`app/src/index.ts`). Frontend routes such as `/skills` and `/vault` would otherwise collide with backend routes, and a hard reload could return JSON. The typed client strips the prefix (`web/app/lib/api.ts`).
- `Dockerfile.web` builds the SPA under Node, not Bun: Bun resolves react-dom's `bun` export condition, which lacks an export React Router's SSR build needs.

### Egress proxy

`app/src/sandbox/egressProxy.ts` is the only route out of a sandbox (`http_proxy`/`https_proxy` are injected by `withEgressProxyEnv` in `execRpc/client.ts`).
It is raw `node:net` because Bun never invokes a server-side CONNECT handler, and all HTTPS egress is CONNECT.

| Request | Result |
|---|---|
| Any host resolving to a blocked range (`net/ssrfGuard.ts`) | Denied before the allowlist is consulted |
| CONNECT to an allowlisted host | Tunnelled |
| CONNECT to any other host | Denied at once; raised to the user (below) |
| Plain HTTP to an allowlisted host | Relayed |
| Plain HTTP to any other host | Denied at once; raised to the user (below) |

- Every destination is resolved once and the connection goes to that vetted IP, so DNS cannot answer differently between check and connect.
- Relayed requests get `Connection: close` (`proxyHttp.ts`), so a later request to a different host does not reuse the connection. The sandbox reaches only allowlisted hosts; nothing from it is judged by the classifier.
- The allowlist is `[sandbox].egress_allowlist` (subdomains match); `egressPolicy.ts` holds the fallback list. Recent denials are kept in memory for Settings.
- Each command gets proxy credentials naming its session (`egressIdentity.ts`, an HMAC keyed by `EXEC_TOKEN`). When a denied request carries valid ones, a denial of that host appends `egress.denied` to the session's log (once, while a request for it is open) and sends the "Approval needed" notice. The chat shows a card with three answers, posted to `POST /api/sessions/:id/egress` and recorded as `egress.decided` (`egressRequests.ts`): allow once (the proxy allows that exact host for that session until a run of the chat ends, read from the log, so nothing needs revoking), always allow (adds the host to `[sandbox].egress_allowlist`; remove it from Settings to revoke), or reject (blocked and not raised again until a run of the chat ends; the 403 then says the user declined). A lapsed "once" or reject, or an "always" removed from the allowlist, raises a fresh request, so the agent can ask again. The 403 body tells the command that the user was asked. A client that sends no valid credentials is denied and listed in Settings only. Policy is by hostname, so allowing a broad host such as `github.com` allows everything on it.
- Exec env vars (Vault page) are the deliberate exception to "no secrets in the sandbox". They are set on every shell call and visible to any command. Use them only for low-value credentials.

## Storage

`data/cortex.db` (`bun:sqlite`) is the source of truth for everything that changes during a run.

| Table | Contents |
|---|---|
| `sessions` | status, provider, model, reasoning effort, `trigger`, `job_id`, real-browser settings |
| `events` | `(session_id, seq)` primary key, `type`, JSON `payload`, `ts`; `seq` is allocated in `appendEvent` inside one immediate transaction |
| `events_fts` | FTS5 index over user and assistant message text, for `search_chats`; a trigger removes rows when events go |
| `jobs` (cron jobs and heartbeats), `skills`, `processes`, `auth_sessions` | scheduler, skill status and approved hash, spawned processes, hashed auth tokens |

- Schema is plain SQL in `app/src/db/migrations/`, applied by dbmate (`db/migrate.ts`) on every boot before the connection opens. No ORM.
- Journal mode is DELETE, not WAL: WAL's shared-memory mapping corrupted the database on Docker Desktop bind mounts. `db/recover.ts` runs `quick_check` at boot and salvages a corrupt file with `sqlite3 .recover`, keeping a backup.
- `sessions.status` is `IDLE | RUNNING | WAITING_FOR_CONFIRMATION | FINISHED | ERROR` (`shared/src/events.ts`). The table's CHECK also allows `PAUSED`, which nothing sets.
- `events` is append-only except three paths: streaming deltas are deleted once the turn's final event lands, edit/retry truncates after a message (`truncateEventsAfter`, which leaves a `history.truncated` marker at a seq above the discarded rows so seq is never reused and every open viewer drops what it holds; `seq` can therefore have gaps), and deleting a session cascades.
- Event shapes are in `shared/src/events.ts`. `appendEvent` is the only durable write path and redacts vault values from `tool.result`, `assistant.message`, `assistant.reasoning` and `artifact` payloads.
- Config stays in TOML: `config.toml` ships defaults, `data/config.toml` holds overrides merged per section (`config/load.ts`). MCP servers live in the `[mcp_servers]` section. Skill source stays on disk under `data/skills*`.

### Why event-sourcing

A live SSE view and a page reload must show the same state. Both read the same rows, so they cannot disagree.

- `GET /api/sessions/:id/stream` polls the events table every 300 ms (`routes/sse.ts`); there is no in-memory event bus. `Last-Event-ID` or `?since=` carries the `seq` to resume from.
- The client (`web/app/lib/sessionStream.ts`) subscribes to the stream first, fetches the snapshot second, and dedupes by `seq`. A failed cycle retries with exponential backoff capped at 30 s.
- A session still `RUNNING` at boot has no live process behind it. `reconcileOrphanedRuns` (`run/recovery.ts`) appends `session.interrupted` and sets `ERROR`. It first gives every `tool.call` that has no result an error result saying its effects are unknown, so replay never sends a dangling call. It is never silently resumed; the chat shows a Resume button (`POST /sessions/:id/resume`) that runs again over the conversation so far.
- `WAITING_FOR_CONFIRMATION` needs no recovery: the pending call is an `approval.requested` event.
- `assistant.delta` and `assistant.reasoning_delta` are display-only and deleted per turn. `buildMessages` replays only `assistant.message`.
- Reasoning is stored as `assistant.reasoning` with `elapsedMs` computed server-side, and is never sent back to the model. Round-tripping reasoning is provider-specific, and Cortex is provider-agnostic. Deriving the duration from delta timestamps would differ between live and reload, because the deltas are gone by then.
- A `user.message` sent while the run was `RUNNING` carries `interrupted: true`, which is how the UI marks it as sent mid-run.

## Agent loop

`startRun` (`run/startRun.ts`) is the one entrypoint for chat, scheduled and heartbeat runs. They differ only in `sessions.trigger`.

```mermaid
flowchart TD
  M["user.message appended"] --> S["startRun: register AbortController, RUNNING, resolveModel"]
  S --> B["buildSystemPrompt + buildMessages from events"]
  B -->|"over budget"| C["compactSession, or fail"]
  C --> B
  B --> T["streamTurn: streamText, deltas to events"]
  T -->|"tool calls"| X["executeToolCalls, serially"]
  X -->|"checkPermission allows"| R["tool.result event, next turn"]
  R --> B
  X -->|"needs review"| W["approval.requested, WAITING_FOR_CONFIRMATION, run returns"]
  W -->|"POST approvals/:callId"| D["decideApproval runs the call, continueRun"]
  D --> B
  T -->|"text only, stop"| F["FINISHED, or auto-continue"]
  T -->|"error"| E["failRun: error event, ERROR"]
```

| File | Role |
|---|---|
| `run/loop.ts` | `runLoop`: per-turn control flow, retry budgets, compaction and continuation decisions |
| `run/turn.ts` | `streamTurn`: one model turn into events; idle timeout |
| `run/toolBatch.ts` | `executeToolCalls`, `runToolAndRecordResult`: permission check, tool retry, result cap |
| `run/toolDef.ts` | `ToolDef` and `PermissionCheck` |
| `run/retryClassify.ts` | which failures are retryable; 404 means model gone |
| `run/tokenBudget.ts`, `run/messages.ts`, `run/compact.ts` | context budget, message replay, compaction |
| `run/resume.ts`, `run/recovery.ts`, `run/failRun.ts`, `run/abort.ts` | approval resume, crash and sleep reconcile, failure path, stop |

- The AI SDK is used only for `streamText`, `generateText` and tool definitions. Tools are passed without `execute`, so `executeToolCalls` can pause for approval before anything runs. The event log is the only run state; the SDK's own agent loop would add a second one.
- `buildSystemPrompt` (`run/systemPrompt.ts`) is rebuilt every turn, because Memory and the connected-services list change mid-run.
- **Steering.** `POST /sessions/:id/messages` on a `RUNNING` session appends the event and returns 202. The next `buildMessages` includes it, so the event log is the queue. A steering message that lands between a `tool.call` and its `tool.result` is deferred in replay until the call resolves. A POST may carry a client `requestId`; a retry with an id the log already holds returns 202 `{ duplicate: true }` without a second event, even if the session has since paused for approval.
- **Stopping.** `run/abort.ts` keeps a process-local `Map<sessionId, AbortController>`. Its signal reaches the model stream and running tools, and exec kills the process when the client disconnects. `streamTurn` checks `signal.aborted` after the stream loop because `fullStream` can end silently on abort.
- **Approvals.** A gated call is serialized: at most one `WAITING_FOR_CONFIRMATION` per session, and later calls from the same turn are dropped for the model to re-request. `decideApproval` registers the run and sets `RUNNING` before any await, so a second decision fails and Stop can abort the approved tool.
- **Failure.** Everything that can throw funnels into `failRun`, which records the `error` event and `ERROR` in separate guarded writes, so a session cannot stay `RUNNING` without an error.
- An unknown tool name or unparsable arguments become a failed `tool.call`/`tool.result` pair the model sees next turn. Invalid-call, truncated-turn and empty-turn retries share a limit of 2; a model that still returns neither text nor a tool call fails the run.
- **Step cap.** 100 bounds consecutive tool-using turns since a person last wrote or approved something (`latestHumanInputSeq`); past it the run fails with a message and can be resumed.

## Permissions

Every tool declares `trust: "sandboxed" | "egress"` (`run/toolDef.ts`), plus optional `alwaysRequiresHuman` and `dynamicTrust(sessionId)`. Sessions have no mode.

| Tier | Meaning | Gate |
|---|---|---|
| `sandboxed` | Effects stay in the session's sandbox or app-local storage; nothing leaves the machine | None |
| Vault access | A skill declares `REQUIRES.secrets` | Once, when a human approves the skill (`skills.dir_hash`); not a `trust` value |
| `egress` | Crosses the sandbox boundary with a real-world effect | `classifyEgress` on this call's destination and payload, every time |

`checkPermission` (`permissions/tiers.ts`): `alwaysRequiresHuman` always pauses, `sandboxed` always runs, `egress` runs unless the classifier flags it.

- Browser tools are `sandboxed` with the default isolated browser and `egress` while the session's real, logged-in browser is active (`dynamicTrust`).
- MCP tools are `egress` unless the server is marked `defaultSafe` or the tool has an override (`mcp/registry.ts`).
- `classifyEgress` is reached through `checkPermission` by tools that run in `app` (`http_request`, skill sends, real-browser calls). `http_request` also re-classifies each redirect hop.
- `classify` (`classifier/classify.ts`) sees only destination and payload, never the goal or conversation, because goal wording bled into judgments of unrelated actions. Payloads are clipped to the first 1,500 and last 500 characters.
- The classifier is not a security boundary: it judges content that can itself be adversarial, and only routes a call toward a human. Any error or timeout fails closed (`flagged: true`).
- Skill approval decides whether a tool exists at all. Trust tier decides whether a call runs. The two compose.
- Untrusted URLs (egress proxy, `safeFetch`, MCP server URLs) share one blocklist and connect to the vetted IP (`net/ssrfGuard.ts`).
- `set_heartbeat` is `sandboxed`, so the agent can enable unattended recurring runs without approval, unlike `propose_scheduled_task`. `search_chats` is `sandboxed` and reads every session's history. `[sessions].cross_session = false` drops it and the other-session file tools from every run, and also turns `shared/` into an ordinary folder of the session's own workspace (no mount).

## Auth

Password with optional TOTP. `app/src/index.ts` mounts a public router (`/api/auth/status`, `/api/auth/login`) and then an authed router behind `requireAuth`. A new route is authenticated unless it is added to the public router.

- Passwords are hashed with `Bun.password` (argon2id) into `data/auth.json`, which `exec` cannot reach. TOTP uses `otpauth` with a ±1 step window; recovery codes are stored hashed and are single-use.
- Sessions are opaque 32-byte tokens; only the sha256 is stored in `auth_sessions` (`auth/tokens.ts`). Revocation is a row delete. "Remember this browser" is a second row kind (`trust`, 30 days).
- Session lifetime and cookie `Max-Age` both come from `[auth].session_ttl_minutes` (30 days in the shipped config); there is no code default.
- Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when `CORTEX_COOKIE_SECURE=1`. Production is same-origin through Caddy. In dev, `web` (:5173) and `app` (:8102) are cross-origin, so CORS (`WEB_ORIGIN`) and `credentials: "include"` apply.
- Login rate limit: 5 failures per 15 minutes per IP, in memory, with at most 1,000 tracked IPs. `clientIp` trusts `X-Forwarded-For` only with `CORTEX_TRUST_PROXY=1`, which `Dockerfile.app` sets because Caddy is always in front.
- WebSocket routes (`browserWs`, `terminalWs`) sit behind `requireAuth` and `wsOriginGuard`, because browsers skip same-origin checks on the handshake.
- Known behaviors: `/api/auth/status` returns the generated first-boot password until first login; a TOTP code can be reused within its window; changing the password does not revoke existing tokens.

## Vault and secrets

`data/vault.json.enc`: PBKDF2-HMAC-SHA256 (600,000 iterations), AES-256-GCM, blob layout `salt || nonce || ciphertext || tag` (`vault/crypto.ts`). It is decrypted only in `app` memory.

- `getSecret()` (`skills/getSecret.ts`) is reachable only from approved skill code through `AsyncLocalStorage`, only for names in the skill's `REQUIRES.secrets`. There is no environment-variable fallback. Every successful read appends a `secret.used` event.
- `appendEvent` scrubs vault values from durable payloads and appends `secret.leak_blocked` with the names. Streaming deltas are not scrubbed, because they are deleted and the final event is.
- Exec env vars are vault entries under the reserved `exec_env:` prefix, which skills cannot declare (`vault/execEnv.ts`).

## Files: three surfaces

| Surface | Location | Scope | User sees it | Tools |
|---|---|---|---|---|
| Workspace | `data/workspace/sessions/<id>`, mounted at `/workspace` in that session's sandbox (`cortex_ts_workspace` volume); `data/workspace/shared` at `/workspace/shared` | One session; a scheduled job's runs share the job's folder; `shared/` is global unless `[sessions].cross_session` is off | No | `workspace_read/write/list/delete` run in `app`; `workspace_exec` runs in the sandbox |
| Session files | `data/session-data/<sessionId>/`, `app` only | One session | Files panel (uploads and agent files) | `session_files_*`; `session_files_export`/`import` bridge to the workspace |
| Inline artifact | An `artifact` event | One session | Chat card only | `render_artifact`, `render_image`, `session_files_write` with `display: true` |

- The tool prefixes carry the distinction so the model's tool list encodes it. A session's workspace is its own; `shared/` is the one place files cross sessions, and any session can read, overwrite or delete what is there. With `[sessions].cross_session` off, new sandboxes get no `shared/` mount and `shared/x` is an ordinary path in the session's own workspace; a live sandbox keeps the mount it started with, and path resolution follows it. `workspace_*` paths resolve `x`, `/x` and `/workspace/x` to the session's own file and `shared/x` or `/shared/x` to the shared folder. `session_files_*_other_session` reads another session's session files only, not its workspace.
- Path confinement resolves symlinks (`lib/confine.ts`), since the sandbox can plant them in the workspace.
- Cross-session reads (`session_files_read_other_session`, `session_files_list_other_session`) are `sandboxed`, like `search_chats`: they read app-local storage and send nothing out.
- Uploads land in session files under `uploads/`. PDF text extraction needs `poppler-utils`, which only the sandbox image has, so `attachments/pdf.ts` copies the file into the session's workspace under a random temp name, runs `pdftotext`, and deletes the copy. The text is cached once at `uploads/<file>.pdf.txt`. A message inlines at most the first 8,000 characters of a PDF or text file and, when it cuts, names the file holding the rest.
- Served session files get a content type from the file kind, never the filename. Non-images download instead of rendering (`routes/sessionFiles.ts`).

## Skills and MCP

A skill is a directory with `index.ts` exporting `TOOLS` and optional `REQUIRES`, plus an optional `SKILL.md` ([extending.md](./extending.md)).

```
data/skills-proposed/<name>/   agent-authored or seeded, awaiting review
data/skills/<name>/            approved
```

| Step | Code | Behavior |
|---|---|---|
| Propose | `skills/propose.ts` | Writes the tree, records its hash |
| Review | `/skills` UI, `skills/declaredHosts.ts` | Shows files, declared secrets and hosts |
| Approve | `skills/approve.ts` | Imports the module, recomputes the hash, moves the tree, records `dir_hash` |
| Load | `skills/registry.ts` | Recomputes the hash on every tool load; a mismatch refuses that skill only |

- `REQUIRES.hosts` is shown on the review card but not enforced.
- Boot stages `app/builtin-skills/*` as pending proposals (`skills/defaults.ts`); a human still approves them.
- Core ships only an MCP client. Remote connectors are configured as MCP servers, not skills: a skill that wraps a remote server blurs hash-pinned local code with a remote connection's different trust.
- MCP tool clients connect and close per call (`mcp/connect.ts`'s `withMcpClient`), so nothing leaks and a server-side session expiry cannot break a long run. One unreachable server does not remove the others' tools.
- Server URLs are checked at connect time; URLs that do not resolve are rejected (`mcp/urlSafety.ts`). Auth modes are headers from vault secrets, OAuth, and GitHub device flow (`mcp/oauth.ts`, `githubDeviceAuth.ts`).
- Built-in servers (GitHub, Exa) can be disabled but not deleted (`mcp/servers.ts`).

## Scheduler and heartbeat

Jobs mirror skills' lifecycle: `proposed` then `approved` then `deactivated` (`scheduler/jobs.ts`, `routes/scheduler.ts`).

- The agent can only propose (`propose_scheduled_task`, `propose_job_update`, both `sandboxed`). A proposal does nothing until a human approves it. Approve, reject, deactivate and delete are human-only routes. A human creating a job in the UI lands it `approved`.
- An agent-proposed job pins the proposing session's provider, model and reasoning effort. `propose_job_update` drops an approved job straight back to `proposed`, and rejecting that proposal deletes the job.
- A job must be deactivated before it can be permanently deleted. A `runOnce` job deletes itself before its single run starts.
- `scheduler/tick.ts` runs every 5 seconds, lists due approved jobs, advances each job's `next_run_at` before its run starts, and calls `startRun(..., "scheduled")`. Each firing is its own session, linked by `sessions.job_id`. `triggerJob` ("Run now") takes the same path and refuses unapproved jobs.
- Due jobs start 5 s apart and then run concurrently, so a backlog does not hit the provider at once.
- Each run is a new session, but a job's runs share one workspace folder (`sessions/job-<id>`), so a job can keep working files between runs. It is removed when the job is deleted. A run-once job deletes itself before its run, so its run keeps a folder of its own.
- A heartbeat is a `jobs` row with `target_session_id` and `every_minutes` instead of a cron (`db/heartbeat.ts`; the Schedule page does not list it). The same tick fires it through `scheduler/heartbeat.ts`: a "continue" `user.message` (source `heartbeat`) in the target session's own event log, skipped while that session is `RUNNING` or `WAITING_FOR_CONFIRMATION`. `Session.heartbeat*` is read from that row. Both kinds read a run's end through `scheduler/outcome.ts`; `consecutive_failures` counts failures in a row, and at 10 the job is deactivated or the heartbeat turned off, with a notice. Deleting a session deletes its heartbeat.

## Notifications

`notifications/notify.ts` makes one POST to `[notifications].url` (format `text` with ntfy-style headers, or `json`) for four events: an approval is waiting (a flagged tool call, or a sandbox command blocked from a host), a scheduled task fails for good, a task is deactivated after repeated failures, and a heartbeat is turned off after repeated failures. The text is built from tool names, titles, error messages and blocked host names, never model output, and the call never throws. The URL is user config, so it may be a private address.

## Job tool limits

A job's `allowed_tools` is copied onto each session it starts (`sessions.allowed_tools`) and enforced in `continueRun`, which every run and every resume after an approval passes through. A run-once job deletes itself before its run starts and an approval can resume a run much later, so the limit lives on the session, not the job.

## Resilience

| Outage | Mechanism |
|---|---|
| Brief network blip during a model call | `streamText` `maxRetries` = 6 with SDK backoff; the abort signal reaches the backoff delay, so Stop still lands |
| Provider goes silent | `[model].timeout_s` is an idle timeout (default 120 s): it resets on every chunk, so slow steady output never trips it; expiry throws `ModelTimeoutError` |
| Run ends in a retryable `ERROR` | A recurring job's `next_run_at` is pulled in by 5, then 15, then 30 minutes (`recordJobOutcome`, by `jobs.consecutive_failures`); the last delay repeats while the failure recurs |
| Host sleeps | The process never restarts, so boot recovery does not run; the scheduler tick detects the gap and reconciles |
| Process restarts | `reconcileOrphanedRuns` closes open tool calls and sets stale `RUNNING` sessions to `ERROR` |
| Browser disconnects | Reconnect with backoff, snapshot, dedupe by `seq`. The stream sends a keep-alive when idle for 15 s and a client that hears nothing for 45 s reconnects |

- `classifyRetryable` (`run/retryClassify.ts`) marks network, 5xx, 429 and idle-timeout failures retryable and records that on the `error` event. A non-retryable failure (bad request, auth) surfaces immediately.
- A 404 from the provider gets a message pointing at Settings. There is no automatic fallback model: models.dev has no successor field, and the user chose the default deliberately.
- `jobs.consecutive_failures` counts runs in a row that ended in `ERROR`; a `FINISHED` run resets it and re-approving a job zeroes it. At 10 the job is deactivated and a notice is sent. A non-retryable failure notifies at once and is not retried early.
- `jobs.retry_pending` marks a pulled-in `next_run_at` so the Schedule page can explain it. `rescheduleSooner` only moves a job earlier. A `runOnce` job has no retry, since it is deleted before it runs.
- Sleep detection: a tick arriving later than `max(3 × interval, 60 s)` means the host slept (`detectResumeGap`). `reconcileStaleRunningSessions` (`run/recovery.ts`) finds `RUNNING` sessions whose last event predates the gap, appends `session.interrupted` and a retryable `error`, sets `ERROR`, and aborts the still-live controller. This takes one tick rather than waiting out a dead socket's timeout.
- A job firing more than 10 minutes after its `next_run_at` records `lateBy` on its `user.message`; `buildMessages` tells the model it is firing late.

## Context budget and compaction

`buildMessages` rebuilds model context from events on every loop iteration and checks it against the model's context window (`run/tokenBudget.ts`).

- Context length and vision support come from the models.dev catalog (`models/modelsDev.ts`), matched by provider `base_url`. An id match is accepted only if the catalog's `api` URL is unknown or agrees, so a self-hosted provider named like a real one cannot borrow its data. `ollama-native` providers read the loaded context from Ollama's `/api/ps`, then `/api/show` (`models/ollama.ts`). A provider's `context_length` replaces all of that: it is the budget window for every kind, and `ollama-native` also sends it as `num_ctx` on every request.
- Unknown context length skips the budget check. Unknown vision support reads as unsupported. There is no guessing.
- A window the system prompt and tools alone fill is not skipped: `resolveTokenBudget` throws `ContextWindowTooSmallError` and the run fails with a message naming the window, since no history could ever fit and compaction cannot help.
- Budget = context length − reserve − tool-definition and system-prompt estimate. Reserve is the larger of `[model].max_tokens` (capped at half the window) and the headroom compaction leaves (it triggers at 75% of the window); when that leaves no history budget, the output reserve shrinks to the headroom first.
- The verbatim tail a compaction keeps (20,000 tokens) and the largest tool result (24,000 characters) are ceilings: each is capped at a quarter of the window (`capToWindow`), so windows of 128k and up are unaffected.
- Compaction triggers before the hard limit because quality degrades well before a provider rejects a request.
- Usage is the larger of the char/4 estimate and the provider-reported input tokens from the previous turn.
- Over-budget history is never silently trimmed. `buildMessages` throws `HistoryExceedsContextError`, and `runLoop` follows `[agent].auto_compact`: true (default) compacts and continues, false fails the run clearly. Auto-compaction is attempted once per turn without tool calls, so a failed compaction cannot loop.
- `compactSession` summarizes through `chooseCompactionBoundary`, which keeps about 20,000 tokens of the newest events verbatim and never splits a call from its result. It writes `history.compacted { summary, throughSeq }` only after the summary call fully succeeds, and rejects an empty summary.
- `buildMessages` replays the latest summary in place of events through `throughSeq`. The event log is untouched, so scroll-back shows everything. This is the one deliberate gap between what the UI shows and what the model sees.
- `repairOrphanedToolResults` drops a result whose call was cut away, because most providers reject it. A call without a result is kept, since it is pending.
- `POST /sessions/:id/compact` works only while `IDLE` or `FINISHED`, regardless of `auto_compact`.

### Tool results and text-only stops

- `limitToolResult` (`run/toolResultLimit.ts`) caps every result at 24,000 characters at the point it becomes an event. Over the cap, strings are cut to head and tail, and the full text goes to `.tool-output/<sessionId>/<callId>.txt` in the workspace, scrubbed, with a pointer for `workspace_read` or grep. Files are swept after 7 days. A tool that wants to return more should write a file.
- A text-only `stop` is not always the end. `run/continuation.ts` asks the `[classifier]` model whether the reply announces a next step the assistant meant to take, and if so appends a `user.message` with `source: "continuation"`. It is bounded to 2 in a row, reset by any turn with tool calls, controlled by `[agent].auto_continue`, and any judge failure counts as finished: a run that stops early is recoverable, one that nudges itself forever is not.

## Providers

`models/registry.ts` resolves a provider per session from `[providers.<id>]`. `kind` selects the AI SDK client: `openai-compatible` (default) or `ollama-native`. A new protocol is one more `kind`, one more `case` in `resolveModel`, and one more UI option.

- The shipped Ollama Cloud provider uses the native `/api`, because its OpenAI-compatible `/v1` shim drops or leaks structured tool calls for some models.
- Reasoning effort goes through `buildReasoningProviderOptions`: a level string for OpenAI-compatible, `{ think: true }` for Ollama. `ollama-ai-provider-v2` validates `think` as boolean, so `resolveModel` wraps `fetch` (`ollamaRequestFetch`) to rewrite that marker to the real level on the wire. The same wrapper adds the provider's `num_ctx`, so every role that uses the server sends identical runner options; a request with a different `num_ctx` makes Ollama reload the model and drop its cache.
- Every model, for either kind, is wrapped with the AI SDK's reasoning-tag extraction: a model that writes `<think>…</think>` into its reply when no reasoning level is requested has it moved to the reasoning channel.
- `api_key_secret` is optional; a provider that names none sends no key.
- `[classifier]` backs the egress classifier, the continuation judge and titles. A `[classifier]` with an empty provider or name uses `[model]`, so one local model can serve every role. Titles are generated after a run ends, over the truncated first message, and only if it has not been renamed.
- Model lists come from the provider's `/models` (`models/list.ts`); `models/discovery.ts` combines catalog, list and capability lookups. Provider and model are per session (`PATCH /api/sessions/:id/settings`, only while `IDLE` or `FINISHED`).

## Outlive-the-turn processes

`spawn_process`, `list_processes` and `kill_process` (`tools/processes.ts`) start commands in the sandbox that keep running after the turn, such as a dev server. Exec's `POST /spawn` returns a PID; `app` records the `processes` row and a `process.spawned` event. Naming, TTLs and reverse-proxying are left to skills.

## API

Hono with Hono RPC: `web` infers its typed client from `app`'s route definitions with no codegen. Route files chain handlers in one expression so inference works (`app/src/index.ts`).

| File in `app/src/routes/` | Covers |
|---|---|
| `auth.ts` | login, logout, password, TOTP |
| `chat.ts` | session list, create, rename, delete, settings, heartbeat, real browser, context |
| `sessionRuns.ts` | messages, edit/retry, stop, compact, approvals |
| `sessionFiles.ts` | uploads, session files, processes |
| `sse.ts` | session snapshot and event stream |
| `settings.ts` | providers, config, memory, system prompt, egress denials |
| `skills.ts`, `scheduler.ts`, `mcp.ts`, `vault.ts`, `execEnv.ts`, `tools.ts` | one resource each |
| `browserWs.ts`, `terminalWs.ts` | live browser view; human terminal into the sandbox (pins the sandbox while attached) |
