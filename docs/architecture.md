# Cortex Architecture

## Overview

Cortex is a personal, single-user autonomous agent. The user gives a goal through a web UI. The agent thinks (via a model resolved per-session, currently Ollama Cloud), decides which tools to call, executes them, observes the results, and appends everything to a durable event log. It can work autonomously in the background, schedule itself to wake up later, and leave long-running processes behind — all streamed to the UI in real time via SSE.

It ships with a deliberately small built-in toolset and grows the rest itself at runtime: when it needs a capability it doesn't have, it proposes a skill, a human reviews and approves it on `/skills`, and it's usable on the very next message — no rebuild. See "Skills" below.

This is a TypeScript/Bun rewrite of an earlier Python/FastAPI/LangGraph version, which has since been decommissioned. The rewrite was architectural, not incremental: a single SQLite event log replaces ~10 JSON state files and per-turn checkpoint files. The container trust split has itself since been redrawn a second time — see "Containers" below — from a static two-shell-container split (one holding secrets and never running agent shell, one running all agent shell and holding none) to a per-session sandbox model scoped by network edge rather than by container identity.

## Containers

`app` (API/vault/event log/scheduler/auth), one disposable `cortex-sandbox-*` container per active session, and `web` (Caddy).

| Service | Holds | Runs agent-authored code? | Network |
|---|---|---|---|
| `app` | vault, event log (SQLite), session files (`data/session-data/`), model calls, MCP client, scheduler, auth | No — never executes arbitrary shell itself, but orchestrates the containers that do (see below) | Normal bridge network (model calls, MCP) + `cortex-sandbox-net` (runs the egress proxy sandboxes use) |
| `cortex-sandbox-<sessionId>` | nothing — zero secrets, no `data/` mount | Yes — every `workspace_exec`/`spawn_process` call for that session | `cortex-sandbox-net` ONLY (Docker `--internal`, no route to the outside world at all) |
| `web` | the built static SPA | No | Caddy: serves static files, reverse-proxies `/api/*` to `app` |

Sandbox containers aren't compose services — `app/src/sandbox/manager.ts` creates one lazily on a session's first `workspace_exec`/`spawn_process` call (by shelling out to the `docker` CLI against the host's own daemon, via a bind-mounted `/var/run/docker.sock` — see Dockerfile.app/docker-compose.yml) and destroys it when that session's run ends. Real session volume is low (~1-5/day on the live instance), so a container-per-session model is cheap: the sandbox image's layers are shared, each session only costs a thin writable diff. A boot-time sweep (`reconcileSandboxesOnBoot`, mirroring `run/recovery.ts`'s RUNNING-session reconcile) removes any left running from a previous `app` process, since `--rm` only fires on a clean stop.

The `cortex-ts-exec` image itself also builds automatically, not just its containers: `manager.ts`'s `ensureExecImage()` checks for the image at boot (`index.ts`, unawaited so it doesn't block HTTP startup) and on-demand before the first real sandbox spawn if it isn't there yet, running `docker build -f Dockerfile.exec` through the same bind-mounted socket. `docker-compose.yml`'s `exec:` service stanza is now only a manual pre-warm escape hatch (`docker compose --profile image-only build exec`, so the very first session doesn't wait on a build) — never a required step.

```
┌──────────┐  docker.sock (create/destroy)   ┌───────────────────────┐
│   app    │ ───────────────────────────────►│ cortex-sandbox-<id>   │
│  :8102   │                                  │ (root, --internal net │
│ vault    │  egress proxy :8105 ◄────────────┤  only, --rm)          │
│ event log│  (only route out — allowlist +   │                       │
│ scheduler│   classify + block internal IPs) │ workspace volume      │
│ auth,MCP │                                  └───────────────────────┘
└────▲─────┘
     │ reverse_proxy /api/* (Caddy → app, same Docker network)
┌────┴─────┐
│   web    │  Caddy: serves the SPA build, proxies /api/* to app
│  :8103   │  browser only ever talks to this one origin
└──────────┘
```

A sandbox container gets root and an isolated view of its own throwaway container on purpose — it holds no vault, no `data/` mount, no auth material, so root there is safe. Unlike the prior two-container design, there IS a real network-level egress guard now: `cortex-sandbox-net` is created `--internal` (Docker's own "no route out" primitive), and `app` — the one container dual-homed onto both this network and the normal bridge network — runs the sole proxy a sandbox can reach (`app/src/sandbox/egressProxy.ts`). That proxy: blocks anything resolving to loopback/RFC1918/link-local/cloud-metadata outright (checked before the allowlist, closing the DNS-rebinding hole an allowlist-only check would leave open), passes allowlisted destinations (npm/PyPI/GitHub, configurable) straight through, and runs anything else — plain HTTP only, since a CONNECT tunnel is opaque once opened — through the same content classifier the skill-send path uses (see "Permissions" below), denying non-allowlisted HTTPS destinations outright rather than judging on host+method alone. Exec env vars (Vault UI → "Exec env vars", `app/src/vault/execEnv.ts`) remain the one deliberate exception to "no secrets in the sandbox": values forwarded into `workspace_exec`/`spawn_process`'s shell env on every call, readable (and, if a command prints them, log-recorded) by that shell — use only for low-value credentials, e.g. a scopeless GitHub token for rate-limit relief, never anything with real write/read-private capability.

`app` is the opposite shape: it never runs adversary-directed shell itself, so it's fine for it to hold every secret (vault, session tokens, auth.json) and have normal internet access for its own outbound calls (model inference, MCP servers) — those are admin-configured endpoints, never agent-chosen URLs. It does hold the host's Docker socket, which is a real escalation path from "code execution in `app`" to "host root" — accepted because code execution in `app` already means the vault/DB/auth material is compromised, which is the worst case Cortex exists to prevent; this mount doesn't meaningfully widen that, and the sandbox containers themselves have no path to the socket at all.

`web` is split into its own process rather than folded into `app`'s Hono server, so static serving stays decoupled from the API (a bug in one doesn't touch the other, and it could sit behind a CDN later without touching `app` at all) — but it's Caddy doing the serving, not a hand-rolled file server, specifically so the browser only ever talks to one origin. That matters for auth: the session cookie is first-party (same-origin through Caddy) rather than cross-origin, which is strictly easier to get right for an app meant to be safely internet-exposed. All backend routes live under `/api/*` (`app/src/index.ts`) so Caddy can route unambiguously by prefix — without it, frontend SPA routes named `/skills` and `/vault` would collide with backend routes of the same name, and a hard reload on those pages could serve a JSON API response instead of the app shell. `web/Caddyfile` proxies `/api/*` to `app:8102` and falls back to `index.html` for everything else (SPA client-side routing).

The `web` image build has one quirk worth documenting: `Dockerfile.web` installs dependencies with `bun install` but runs the actual `react-router build` under real Node, not `bun run build`. Bun's own module resolver honors a `"bun"` condition in package.json `exports` maps, and react-dom's `server.bun.js` is missing an export (`renderToPipeableStream`) that react-router's SSR-bundle build step expects — building under Bun fails, building under Node (same installed `node_modules`, since both stages are Debian/glibc-based to keep native deps like rollup binary-compatible) doesn't.

## Storage: one SQLite file, event-sourced

`data/cortex.db` (`bun:sqlite`, DELETE/rollback-journal mode — not WAL, since WAL's shared-memory mmap coordination doesn't survive Docker Desktop's bind-mount translation layer reliably) is the single source of truth for everything that changes during a run. No per-session JSON files, no per-turn checkpoint files.

```sql
sessions   -- id, status, provider, model, trigger, job_id (FK → jobs, ON DELETE SET NULL)
events     -- (session_id, seq) → type, payload, ts — append-only
events_fts -- FTS5 index over user.message/assistant.message text — search_chats tool
jobs       -- scheduler
skills     -- proposed/approved/deactivated, dir_hash, required_secrets
processes  -- PIDs spawned via the sandbox's outlive-the-turn primitive
auth_sessions -- opaque session/trust token hashes
```

No `mode` column and no `capability_approvals` table: the three-tier trust model (sandboxed/vault/egress — see "Permissions" below) replaced the `basic|ask|dangerous` session mode and per-bucket approval caching outright, so there's nothing per-session left to configure or durably approve at that granularity. `sessions.job_id` is a native column, not a title-string-matching heuristic — a scheduled job's each firing is its own session row, related back to the job that spawned it by a real foreign key.

`sessions.status` is a persisted enum — `IDLE | RUNNING | WAITING_FOR_CONFIRMATION | PAUSED | FINISHED | ERROR` — never inferred from "is a file present." `events` is append-only and `WITHOUT ROWID`, keyed by `(session_id, seq)` where `seq` is a per-session monotonic counter allocated inside a `BEGIN IMMEDIATE` transaction.

The model's reasoning/thinking trace is durable the same way its final answer is: `assistant.reasoning_delta` streams live (deleted once the turn lands, same as `assistant.delta` — see "Gotchas" below), then `assistant.reasoning` persists the full text, rendered as a collapsible "Thought for Ns" bubble either live or on reload. It is never replayed back into model context by `buildMessages()` — round-tripping reasoning verbatim is provider-specific (Anthropic requires an exact encrypted signature back on every turn) and Cortex is provider-agnostic, so each turn's reasoning is display-only, generated fresh rather than fed back in. The "Ns" duration is computed once, server-side from real wall-clock timing, and stored as `elapsedMs` directly on the durable `assistant.reasoning` event — never re-derived client-side from `assistant.reasoning_delta` timestamps, since those rows are gone by the time a reload replays the event; deriving it that way silently disagreed between live and reload (a live view showed one duration, a reload of the same turn showed a different, wrong one) until caught. A `user.message` also carries an optional `interrupted: true` when it was appended while the session was already `RUNNING` — the durable, replay-consistent signal the UI badges as "sent mid-run," rather than trying to detect steering from timing after the fact.

Config (`config.toml`, `data/config.toml` override) and the MCP registry (`mcp_servers.toml`) stay flat TOML files — human/agent-editable, git-diffable, deliberately not in the database. Skill *source* also stays on disk (`data/skills/`, `data/skills-proposed/`); the `skills` table only tracks status/hash/metadata.

Schema lives entirely in `app/src/db/migrations/` (plain SQL, [dbmate](https://github.com/amacneil/dbmate) — no ORM). `db/client.ts` shells out to `dbmate up` as a module-load side effect, before opening its own connection, on every boot; dbmate tracks applied migrations in its own `schema_migrations` table and no-ops the rest, so this is safe to run every time, fresh install or not.

### Why event-sourcing

The old system's worst bug class was live SSE state and a plain page reload disagreeing about what happened — because they were reconstructed by two different code paths (an in-memory event bus vs. a LangGraph checkpoint). With one durable event log, both paths read the exact same rows:

- **Reconcile-on-reconnect**: the client subscribes to the live SSE stream first (buffering, not rendering), *then* fetches a snapshot, *then* replays buffered events with `seq > watermark`, deduped by `seq`. No gap, no double-render, regardless of interleaving. `Last-Event-ID` carries the per-session `seq` so a reconnect resumes exactly where it left off (`app/src/routes/sse.ts`, `web/app/lib/useSessionEvents.ts`).
- **Boot-time recovery** (`app/src/run/recovery.ts`): any session found `RUNNING` at startup has no live process behind it — it's reconciled to `ERROR` via a `session.interrupted` event, never silently resumed. A human has to click Resume.
- **`WAITING_FOR_CONFIRMATION` needs no recovery step at all** — the pending tool call is already a durable event, not a side file. This is the actual fix for the old system's interrupt-race bug (a crash landing between a pause firing and the approval banner registering used to surface as a generic error): there's no window where the pause exists only in memory.

## Files: three surfaces, deliberately not one

Three different things all look like "the agent saves a file," and conflating them either leaks data across sessions, hands the exec sandbox something it was never meant to touch, or clutters a user-visible list with scratch data. Each has its own tool prefix specifically so the model's tool list itself carries the distinction, not just a paragraph of prose it might not read:

| Surface | Where | Scope | Visible to user? | Tools |
|---|---|---|---|---|
| **Code execution sandbox** | `data/workspace`, mounted into `exec` at `/workspace` (the `ts_workspace` Docker volume) | **Global** — one directory shared by every session and by `exec` itself | No — no UI, not what "save this for the user" means | `workspace_read/write/list/delete/exec` (`app/src/tools/workspace.ts`) |
| **Session files** | `data/session-data/<sessionId>/`, app-only (bind-mounted into `app`, never into `exec`) | Per-session, private to the session that created it | Yes — the session's files panel; uploads and agent-written files together | `session_files_read/write/list/delete`, plus `session_files_export`/`import` as the explicit bridge to the sandbox above |
| **Inline artifact** | Nowhere on disk — an `artifact` event in the session's own event log | Per-session, ephemeral (exists only as chat history) | Yes — a card in the chat stream, but **not** in the files panel and not reopenable except by scrolling back | `render_artifact` (content-carrying) and `session_files_write`'s `display:true` (file-backed — same card, but the file also persists) |

The workspace being *global* (not per-session) is the trap most worth naming: a script one session writes with `workspace_write` is readable — and `workspace_delete`-able — by every other session's `workspace_*` calls too, since there's no session subdirectory involved at all. Session files have no such hazard; `sessionData/store.ts`'s `resolveInSessionDir` scopes every path to one session's own directory and rejects any `..` escape, the same guard shape `workspace.ts`'s `resolveInWorkspace` uses for its own (global) root.

Cross-session reach exists, but only as an explicit, gated exception: `session_files_read_other_session` / `session_files_list_other_session` / `search_chats` (full-text over `events_fts`) are read-only, capability-gated under `session_data_cross` through the same ask/dangerous approval pipeline as everything else (see "Permissions" below) — basic mode doesn't expose them at all.

Attachments a human uploads (`app/src/attachments/attachments.ts`, `POST /sessions/:id/upload`) land directly in session files (`uploads/` subpath) — the same surface the agent's `session_files_*` tools operate on, not a separate mechanism. PDF text extraction still has to happen in `exec` (only that container has `poppler-utils`), so it copies the file into the workspace under a random temp name, runs `pdftotext`, and deletes the temp copy — the upload itself never lives in the exec-shared volume.

## Agent loop

`startRun(sessionId, trigger)` (`app/src/run/startRun.ts`) is the single entrypoint used by chat, the scheduler, and the heartbeat alike — one run shape, not three code paths, distinguished only by the `trigger` tag (`chat | scheduled | heartbeat`) on the session.

```
user.message event appended
    │
    ▼
startRun()
    │  buildMessages() reconstructs ModelMessage[] from durable events
    │  (assistant.delta is NOT durable — only assistant.message is)
    ▼
runLoop() — app/src/run/loop.ts
    │  streamText() from the Vercel AI SDK, tool calls manually intercepted
    │  (no execute() passed to tool() — see "Harness" below for why)
    │  system: run/systemPrompt.ts's buildSystemPrompt(sessionId), rebuilt fresh
    │  every turn — identity, the user, trust tiers, Memory, connected services
    │  per tool call: checkPermission() — allowed → execute + tool.result event
    │                                   → denied  → approval.requested event,
    │                                     status → WAITING_FOR_CONFIRMATION
    ▼
assistant.message / session.status_changed events appended
```

**Steering**: a message sent while a run is already `RUNNING` doesn't queue separately — `buildMessages()` (`app/src/run/messages.ts`) replays every `user.message` event from the log on each run-loop iteration, so a message appended mid-run is just there the next time context gets rebuilt. The event log itself is the queue.

**Stopping**: `app/src/run/abort.ts` keeps a process-local `Map<sessionId, AbortController>` — deliberately *not* persisted, since an abort signal only makes sense for a run still live in this process. `runLoop()` checks `signal.aborted` explicitly after the stream-consuming loop finishes (not only in a catch block) — the AI SDK's `fullStream` can end silently on an early abort with nothing thrown, which would otherwise misread as "the model legitimately said nothing" instead of a stop.

**Resuming a gated call**: `decideApproval()` (`app/src/run/resume.ts`) appends an `approval.decided` event, executes the call if approved, records the session-scope capability grant if applicable, and re-enters `startRun`. Gated calls execute **serially** — at most one `WAITING_FOR_CONFIRMATION` per session — which sidesteps any parallel-approval replay hazard by construction rather than by careful bookkeeping.

## Permissions

Every tool declares `trust: "sandboxed" | "egress"` (`app/src/run/loop.ts`'s `ToolDef`), plus an optional `alwaysRequiresHuman` and an optional `dynamicTrust(sessionId)` for tools whose real trust tier depends on session state (e.g. browser tools resolve to `"egress"` only when the session's real, logged-in browser is active — see `browserModeFor`). There is no per-session `mode` — the old `basic|ask|dangerous` ladder and per-tool `capability`/bucket-approval-caching model were replaced outright by three tiers, scoped by network edge, not by which tool or session initiated a call:

1. **`"sandboxed"`** — stays entirely inside the session's own disposable sandbox container (see "Containers"), including reads to allowlisted registries. Never gated, never classified, regardless of session or mode — there is no mode to vary this by anymore.
2. **Vault-secret access** — not a third `trust` value at all. Gated once, at skill-approval time, by a human reading the code and approving it (`skills.dir_hash`, see "Skills" below) — after that, an approved skill calls `getSecret()` unattended, no per-call gate. Independent of a tool's `trust` tier.
3. **`"egress"`** — a call crossing the sandbox's network boundary with a real-world effect, classified per-call on destination+payload (`classifyEgress`, `app/src/permissions/tiers.ts`) regardless of whether it originated from a raw `curl` inside a tier-1 sandboxed exec (routed through the egress proxy, `sandbox/egressProxy.ts`) or a pre-approved skill's send call (which runs in `app`, so it needs its own call into the identical `classifyEgress` check — the proxy alone doesn't cover it, since skills never touch the sandbox network).

`checkPermission` (`app/src/permissions/tiers.ts`): `alwaysRequiresHuman` always pauses regardless of tier; `"sandboxed"` is always allowed; `"egress"` is allowed iff `classifyEgress` doesn't flag it. **Fails closed** on any classifier error/timeout, same as before.

The classifier itself (`app/src/classifier/classify.ts`) takes only `destination` and `payload` — never conversation/goal text — judging whether the specific outbound content is abusive, exfiltrating, or otherwise real-world-harmful. Narrowing its input to just the call's own content (rather than the whole session's goal) was a deliberate fix for false-positive classifications the wider-context version produced.

Skill-approval (does this tool exist at all) and tier gating (can this specific call run right now) are independent, composing layers — a skill still has to be approved before its tools are even in the model's tool list, regardless of trust tier.

## Auth

Password + optional TOTP 2FA, guarding every API route except `/api/auth/status` and `/api/auth/login` (deny-by-default allowlist in `app/src/index.ts`).

- **Password**: hashed with Bun's native `Bun.password` (argon2id by default — stronger than the old system's bcrypt, no separate dependency). Stored in `data/auth.json`, a flat file at the same trust level as the vault — and, like the vault, unreachable from `exec` (no `data/` mount there), which is what makes storing it there safe.
- **TOTP**: `otpauth` package, single-use recovery codes (hashed, never stored plaintext). `app/src/auth/totp.ts`.
- **Sessions are opaque bearer tokens, not JWT.** A random 32-byte base64url token; only its sha256 is stored, in the `auth_sessions` SQLite table (`token_hash`, `kind`, `created_at`, `expires_at`). This was a deliberate departure from the old system's JWT-with-persisted-signing-secret design: with a real database, a session is just a row, revocation is a `DELETE` (the old code's own docstring admitted "nothing to revoke it early"), and "remember this browser" is a second *row kind* (`kind = 'trust'`, 30-day TTL) sharing the exact same primitive instead of a second token format riding the same signing secret with a `purpose` claim to keep them apart.
- **Rate limiting**: in-memory only, per-IP, 5 failed attempts / 15 minute window, capped tracked-IP count — not persisted, and shouldn't be (a restart clearing counters is a fine reset for a brute-force guard). The IP itself (`app/src/auth/middleware.ts`'s `clientIp()`) comes from the real TCP connection (Hono's `getConnInfo`, `hono/bun`) by default, not a header a client could spoof — it only trusts `X-Forwarded-For` when `CORTEX_TRUST_PROXY=1` is explicitly set, which `Dockerfile.app` sets by default because the shipped topology always puts Caddy — a trusted proxy — in front of `app`.
- **Cookies**: `HttpOnly`, `SameSite=Lax`, `Secure` when `CORTEX_COOKIE_SECURE=1` (off by default so plain-HTTP localhost still works). In production these are same-origin (browser only ever talks to `web`/Caddy), so `SameSite=Lax` is sufficient — no cross-origin `credentials`/CORS handling needed there. In dev, `web`'s Vite server (:5173) and `app` (:8102) really are cross-origin, so `app/src/index.ts`'s CORS config (`WEB_ORIGIN`, `credentials: true`) and the frontend's `credentials: "include"` fetches exist for that case.

## Vault

`data/vault.json.enc` — same format as the old Python system, byte-compatible: PBKDF2-HMAC-SHA256 (600,000 iterations), 32-byte derived key, AES-256-GCM, `salt || nonce || ciphertext || authtag` (`app/src/vault/crypto.ts`). Decrypted only in `app`'s memory, never logged, never written to disk decrypted.

`getSecret()` is never model-callable — it's only reachable from already-approved skill code, via `AsyncLocalStorage`, and only for secret names the skill declared in `REQUIRES.secrets` (`app/src/skills/getSecret.ts`). No caller identity, no environment-variable fallback anywhere in this chain — an undeclared secret name is denied even if it exists in the vault.

## Skills

A **skill** is the single unit for everything the agent grows for itself at runtime. A directory, not a single file — so a skill with real logic isn't forced into one file:

```
data/skills-proposed/<name>/    # agent-authored, awaiting review
├── SKILL.md                     # agent-facing usage notes, fetched on demand — see EXTENDING.md
├── index.ts                     # exports TOOLS, REQUIRES.secrets
└── ...supporting .ts modules

data/skills/<name>/              # approved, promoted here on approve
```

Lifecycle: **propose** (`app/src/skills/propose.ts` — writes the tree, hashes it) → **review** (`/skills` UI shows the diff, highlighting any new `getSecret()` calls) → **approve** (`app/src/skills/approve.ts` — recomputes the hash from scratch, never trusts the one recorded at propose time; reads `REQUIRES.secrets` via a dynamic import; moves the tree; records the hash) → **load** (`app/src/skills/registry.ts` — boot-time integrity check: the on-disk tree must still hash to what was approved, or the skill refuses to load).

Core ships only an MCP client primitive (`app/src/mcp/`). Remote connectors are configured through the MCP registry (`app/src/mcp/registry.ts`, `oauth.ts`, config.toml + Vault, the `/mcp` UI), not built as skills — a skill that wraps `connectMcpServer` for some third-party server duplicates what the registry already does and blurs skills' local-code, hash-pinned trust model with a remote connection's very different one. See EXTENDING.md's "Skills vs. MCP servers" section.

## Scheduler

`jobs` table, cron expressions parsed via `cron-parser`. A tick loop (`app/src/scheduler/tick.ts`) checks for due, `approved` jobs and fires `startRun(sessionId, "scheduled")` — the exact same entrypoint chat uses; `triggerJob()` fires the same path on demand (Schedule page's "Run now", ignoring the cron schedule) and refuses anything not `approved`.

Jobs mirror skills' `proposed → approved → deactivated` lifecycle (`app/src/scheduler/jobs.ts`, `app/src/routes/scheduler.ts`), for the same reason: the agent's own tool (`propose_scheduled_task`, `app/src/tools/scheduleTask.ts`, `trust: "sandboxed"` like `propose_skill`) can only ever draft a proposal that sits inert until a human approves it on the Schedule page — it can neither fire nor be triggered on demand until then. A human filling in the Schedule page's own creation form *is* the approval, so that path still lands `approved` directly, zero added friction. Approve/reject/deactivate/reactivate/permanent-delete are human-only, reached through `routes/scheduler.ts`, never agent tools — an approved job has to be deactivated before it can be permanently deleted, same as skills. `list_scheduled_tasks` is the only other agent tool, also `trust: "sandboxed"` (read-only).

An agent-proposed job is pinned to the creating session's mode at propose time (`jobs.mode`), so it can never later run at a looser mode than the session that made it — no update path can loosen that pin either. A job can be created `run_once`: it deletes itself after firing instead of advancing `next_run_at`, and that choice is fixed at creation too.

Heartbeat (`app/src/scheduler/heartbeat.ts`) is per-session, not a single global mechanism: any session can enable it (from the chat UI, or by calling the `set_heartbeat` tool mid-conversation) to get a periodic "continue autonomously" turn injected into its OWN event log, on its own interval — the agent wakes with full memory of what it was doing, unlike a scheduled job's fresh session. A status guard skips a due beat if the session is `RUNNING` or `WAITING_FOR_CONFIRMATION` (a timer must never yank a session out of either — the exact interrupt-race class this rewrite exists to kill).

## Resilience to network blips

Two independent retry layers, tuned for two different outage lengths — distinct from the session-state resilience in "Storage" above, which is about the UI showing the truth on reconnect, not about a model API call surviving a dropped connection.

`runLoop()`'s `streamText()` call sets `maxRetries` from `[agent].max_model_retries` (default 6), so the AI SDK's own exponential backoff (2s, 4s, 8s, ...) absorbs a brief blip — DNS hiccup, wifi reassociating — inside a single run, before it ever reaches `ERROR`. `abortSignal` is threaded through to that backoff's `delay()` call, so Stop still lands immediately mid-retry, not just between tool calls. Only network/5xx/429-shaped failures are retried this way: the SDK wraps a `RetryError` (`reason: "maxRetriesExceeded"`) around the underlying `APICallError` once every attempt was retryable and it still ran out; a non-retryable failure (bad request, auth) surfaces immediately instead of burning through the backoff. `runLoop()`'s outer catch reads that classification and records it on the `error` event's `retryable` field. A 404 (`isModelNotFoundError`) gets its own message pointing at Settings instead of the raw provider response — this is deliberately detect-and-surface, not an automatic fallback to a guessed replacement model: the models.dev catalog already wired into `models/discovery.ts` has no "recommended successor" field, so picking one on the user's behalf would be a heuristic Cortex can't stand behind, applied to a knob (the default model) the user set deliberately.

If a run still ends in `ERROR` with `retryable: true`, and the job that started it is a *recurring* scheduled job (`app/src/scheduler/tick.ts`), the scheduler pulls `next_run_at` in to ~30 minutes later instead of waiting for the job's normal cron cadence (`jobs.ts`'s `rescheduleSooner`, which only ever moves a job's next fire earlier, never later — so a job with a tighter natural cadence than 30 minutes is untouched). This repeats every ~30 minutes for as long as the failure keeps recurring, not just once. A one-shot job (`run_once`) has no such fallback — `tick.ts` deletes it before it ever runs, so a failure there is unrecoverable by construction. Neither layer touches a genuinely non-retryable failure (bad prompt, tool error, auth) — retrying wouldn't change the outcome. `jobs.retry_pending` tracks whether the stored `next_run_at` is this kind of pulled-in retry versus the cron's own next occurrence, so the Schedule page can say why a job's next run looks earlier than its cron would predict — set by `rescheduleSooner`, cleared by anything that recomputes `next_run_at` from the cron itself (`markRun`, `approveJob`, `reactivateJob`, a cron edit).

A laptop sleep is a third, distinct outage shape neither layer above catches on its own: Docker Desktop suspends and resumes its VM with the host, so `app`'s process never restarts, and `run/recovery.ts`'s boot-only `reconcileOrphanedRuns()` never runs. Instead the model call's socket dies during sleep and `[model].timeout_s` only fires minutes to hours *after* wake, then the ~30-minute retry above picks it up later still — two real scheduled runs took 1h49m and 3h39m to self-heal this way. `scheduler/tick.ts`'s `setInterval` callback firing late by far more than its own interval is itself the signal this happened (`detectResumeGap`); on that signal, `run/resumeRecovery.ts`'s `reconcileStaleRunningSessions` finds every `RUNNING` session whose last event predates the sleep, aborts its live call (`run/abort.ts`'s `requestStop`, since the process itself never restarted), records a `session.interrupted` + retryable `error` event, and sets it to `ERROR` — landing within one tick instead of waiting out the dead socket's timeout. A recurring job among those reconciled sessions gets the same ~30-minute retry as any other retryable failure. Separately, a job firing more than ~10 minutes after its own `next_run_at` (sleep-caused or not) gets that lateness recorded on its `user.message` event (`lateBy`) so a catch-up run knows it's late instead of opening with a stale "good morning," and `runDueJobs()` spaces out multiple jobs due in the same tick by a few seconds so a post-sleep backlog doesn't stampede the model provider all at once.

## Tool result size

Every tool result is re-sent on every later turn, so one oversized result costs its size times the number of turns that follow. `run/toolResultLimit.ts` caps each result at `[agent].max_tool_result_chars` (default 24k) at the one point where a result becomes a `tool.result` event (`runToolAndRecordResult`): oversized strings inside the result are cut to head+tail and the full text is written to the workspace's `.tool-output/<callId>[.<field>].txt` (scrubbed of vault values like any durable payload), with a pointer the model can follow via `workspace_read`'s `offset`/`limit` or grep from `workspace_exec`. The durable event is the small version too. Upstream of that, `http_request` converts HTML responses to readable text (`net/htmlToText.ts`, `raw: true` opts out) and `browser_read` drops nameless `generic` wrapper nodes (`browser/snapshotCompact.ts`) — nobody ships raw markup to a model. This is the shape every surveyed harness converged on (Gemini CLI, OpenHands, pi-mono, OpenClaw: a per-result cap in the 8k–50k range with spill-to-file).

## Text-only stops

A turn that ends with text and no tool call and a `stop` finish reason is a legitimate finish as far as the provider is concerned, but a model mid-task does sometimes stop on a progress note ("Pickett: $80. Two left."). `run/continuation.ts` asks the `[classifier]` model whether the last reply announces a next step the assistant meant to take itself; if so the loop appends a `user.message` with `source: "continuation"` and keeps going. Bounded by `[agent].max_auto_continues` consecutive nudges (default 2, reset on a turn with tool calls), off per `[agent].auto_continue`, and any judge failure resolves to finished — a run that stops early is recoverable by the user, one that nudges itself forever is not. This is the Stop-hook shape (Codex, Claude Code) rather than Cline/Roo's unconditional "you did not use a tool" bounce, which needs prompt text and a terminal tool.

## Context window / compaction

`run/messages.ts`'s `buildMessages()` reconstructs model context from the event log on every run-loop iteration and checks it against the model's own context window — not a fixed message count. `models/discovery.ts` looks up context length and vision support from the [models.dev](https://models.dev) catalog, matched against `config.toml`'s provider entries by `base_url` first (falling back to a direct provider-id match only when the catalog's own `api` URL is unknown or agrees with `base_url`, so a self-hosted provider that happens to share a name with an unrelated models.dev entry can't silently borrow its data) — this covers any provider in that catalog, not just one vendor. A provider or model missing from the catalog gets no guess: the budget check is skipped entirely rather than assuming a window size, and vision support reads as unsupported rather than falling back to a hardcoded model-name prefix list (that list existed once, went stale, and was removed).

The budget is the context length minus a reserve minus an estimated per-tool-definition overhead (tool descriptions and schemas are resent every turn, and vary a lot by mode). The reserve is the larger of room for `[model].max_tokens` output (capped at half the context length) and the headroom `[agent].compact_at` leaves (default 0.75 — compaction fires at three quarters of the window, not at the hard limit, because model quality degrades long before a provider rejects a request; Gemini CLI compacts at 50%, Codex/Cline/Roo at 90%). Usage is the larger of the char/4 estimate and the provider's own reported input tokens from the previous turn (`assistant.message`'s `usage`), since HTML and code tokenize denser than the estimate assumes. History that no longer fits is never silently head-trimmed. `buildMessages()` throws `HistoryExceedsContextError` instead, and `run/loop.ts` decides what happens next based on `[agent].auto_compact`: `"always"` (the default, matching Pi's own compaction behavior — proactively keep going, never stop and wait for a human) auto-compacts regardless of trigger; `"automated"` auto-compacts for `scheduled`/`heartbeat` runs — nothing watches those the way a human watches a chat — but fails clearly for `chat` runs; `"never"` always fails the run with a message pointing at the manual Compact action. Either path funnels through `run/compact.ts`'s `compactSession()`, which summarizes the current context (itself budget-checked, so re-compacting summarizes the prior summary plus what's new, not the raw log again) via one `generateText()` call against the session's own model, then appends a `history.compacted` event (`{ summary, throughSeq }`) — written only once that call fully resolves, never partially. `throughSeq` is chosen by `chooseCompactionBoundary()` to leave roughly `[agent].compact_keep_recent_tokens` (default 20k) of the newest history verbatim after the summary, never splitting a `tool.call` from its result — the model keeps the exact page refs and partial results it was just using instead of a paraphrase of them. Auto-compaction is bounded to once per turn (reset on any turn with tool calls), so a compaction that doesn't bring history under budget fails the run instead of looping, while a multi-day run can still compact as often as it needs. `buildMessages()` replays the latest such event's summary in place of everything through `throughSeq`; the full event log is untouched, so scroll-back still shows everything — this is the one deliberate, narrow exception to "live state and reload state are the same truth," since what changes is only what's sent to the model, never what the UI shows. On-demand compaction (`POST /sessions/:id/compact`, gated to `IDLE`/`FINISHED` like `updateSessionSettings`) works regardless of the `auto_compact` setting. Both compaction and the pre-compaction budget check share one orphan-repair pass (`repairOrphanedToolResults`): a cut that separates a `tool` result from its `tool-call` is a hard API error for most providers, so a surviving result whose call didn't survive is dropped too — the reverse (a surviving call with no result) is never touched, since that's a genuinely pending call, not cut damage.

## The outlive-the-turn primitive

Some agent work (a small full-stack app's dev server, for instance) needs to keep running after the turn that started it ends. `exec`'s `POST /spawn` records a PID + command and returns immediately; the agent-facing side is `spawn_process`/`list_processes`/`kill_process` (`app/src/tools/processes.ts`), which write the `processes` table row and `process.spawned` event and call exec's `/kill/:id` to stop one. Naming, TTL, and reverse-proxying a spawned process are deliberately **not built**; they're left for a future self-authored skill, since core stays minimal by design (see AGENTS.md's north star).

## Harness

The Vercel AI SDK is used narrowly: `streamText()` and tool *definitions* only — never its higher-level agent/orchestration abstractions. Tool calls are manually intercepted (no `execute` passed to `tool()`) specifically so permission gating can pause a run *before* a tool actually executes, not after. The event log is the only source of run-state truth; reaching for the SDK's own agent loop would reintroduce a second one, which is the exact bug class this rewrite exists to kill.

Provider resolution is a small per-session registry (`app/src/models/registry.ts`), runtime-switchable per session, provider-agnostic by design. Each `[providers.<id>]` entry names a `kind` (`"openai-compatible"`, the default, or `"ollama-native"`) selecting which AI SDK provider construction to use — `createOpenAICompatible` or `ollama-ai-provider-v2`'s `createOllama`. This exists because Ollama Cloud's OpenAI-compatible `/v1` shim silently drops or leaks some models' structured tool calls (observed with MiniMax's own `<minimax:tool_call>` XML syntax leaking into plain text) — its native `/api` endpoint parses model-specific tool-call formats server-side instead, so the shipped `ollama-cloud` provider uses `kind = "ollama-native"` against `https://ollama.com/api`. Reasoning-effort passthrough goes through `buildReasoningProviderOptions()` so `run/loop.ts` doesn't special-case either provider's option namespace: an effort-level string for OpenAI-compatible, `{ think: true }` for Ollama's native API. Ollama's own wire protocol actually accepts a string level too (`"low"`/`"medium"`/`"high"`/`"max"`), but `ollama-ai-provider-v2`'s `providerOptions.ollama.think` is zod-validated as boolean-only — a string there fails before it ever reaches the request. `resolveModel()` works around this with a custom `fetch` (`ollamaThinkLevelFetch`) that intercepts the one outgoing request already carrying `think: true` and rewrites it back to the real effort string before it hits the wire, restoring the level the package would otherwise flatten. Adding a new protocol later is one more `kind` value, one more `case` in `resolveModel()`'s dispatch, one more UI dropdown option — not a plugin system.

## API

Hono + Hono RPC (`hc<AppType>()`) — the frontend's typed client is inferred directly from `app`'s route definitions, zero codegen. All routes are mounted under `/api` (`app/src/index.ts`) — not cosmetic: it's what lets Caddy (`web`'s Dockerfile.web) decide "static file or proxy to `app`" unambiguously, since frontend SPA route names (`/skills`, `/vault`) would otherwise collide with backend route names of the same thing. The frontend's Hono RPC client (`web/app/lib/api.ts`) peels the `/api` segment back off at construction time (`hc<AppType>(base).api`), so call sites read exactly as if the prefix didn't exist.

```
POST   /api/auth/login /api/auth/logout          — session cookie issuance/revocation
GET    /api/auth/status                          — public: totp required?, first-boot password
POST   /api/auth/totp/setup|confirm|disable      — 2FA enrollment
GET    /api/sessions                             — list
POST   /api/sessions                             — create
POST   /api/sessions/:id/messages                — send (or steer a running session)
POST   /api/sessions/:id/stop                    — abort
POST   /api/sessions/:id/approvals/:callId       — resolve a WAITING_FOR_CONFIRMATION pause
GET    /api/sessions/:id                         — snapshot (session + events)
GET    /api/sessions/:id/stream                  — SSE tail, Last-Event-ID resumable
GET    /api/providers  GET /api/config           — settings
PATCH  /api/sessions/:id/settings                — mode/provider/model, only while IDLE/FINISHED
GET    /api/skills  GET /api/skills/:name/files
POST   /api/skills/:name/approve|reject
GET    /api/jobs  POST /api/jobs  PATCH/DELETE /api/jobs/:id
GET    /api/vault  POST /api/vault               — key names only ever leave the server
```

Everything above requires a valid session cookie except `/api/auth/status` and `/api/auth/login`.
