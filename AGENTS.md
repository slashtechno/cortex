# Cortex — Agent Coding Guide

For user docs see README.md; for operations see OPERATIONS.md; for system design see ARCHITECTURE.md; for writing skills see EXTENDING.md; for what's still ahead see `plans/`.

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
ARCHITECTURE.md's "Storage" and "Agent loop" sections.

**North star:** broad capability, delivered with a small, stable, user-visible system prompt — no per-feature prompt blocks — on top of Cortex's own structural security/permission model (the `app`/`exec` process split, the vault the agent's shell can't reach, human-approval-gated skills — see ARCHITECTURE.md's "Containers" and "Permissions" sections). Concretely: a new capability earns its place by fitting the existing capability-bucket/mode system and reusing what's already there (a `capability: null` read, message content instead of a new tool, an existing container boundary) rather than by adding a new kind of trust, a new always-on prompt block, or a softer/convention-level guarantee. The one system prompt (`run/systemPrompt.ts`) covers identity, the user, trust tiers, Memory, and connected services — a feature that wants its own paragraph appended to it on top of that is the sign to find a smaller version, not to grow it further. Core also stays deliberately minimal — the agent grows its own capability via skills (see EXTENDING.md) rather than everything shipping built-in.

## Patterns

**Adding a built-in tool**: write a `ToolDef` (`app/src/run/loop.ts`'s interface — `name`, `description`, `inputSchema`, `capability`, `execute`) and register it wherever tools are gathered for a run.

**Skill anatomy**: a directory under `data/skills-proposed/<name>/`, `index.ts` exporting `TOOLS` (and `REQUIRES.secrets` if needed) — see EXTENDING.md's "Anatomy" and "`index.ts`" sections for the shape and a worked example. Every tool declares `trust: "sandboxed" | "egress"` — "sandboxed" means its effects stay inside the session's own disposable sandbox (or app-local, session-scoped storage), always available, never gated; "egress" means it crosses the sandbox's network boundary with a real-world effect, classified per call on destination+payload. Vault-secret access isn't a third trust value: it's gated once at skill-approval time (`skills.dir_hash`), independent of a tool's trust tier. See ARCHITECTURE.md's "Permissions" section for the exact pipeline.

**Secrets in skills**: declare in `REQUIRES = { secrets: ["KEY"] }`, fetch at call time via `getSecret("KEY")` — denied if the name wasn't declared, even if it exists in the vault (see EXTENDING.md). Never store a secret value in a variable that outlives the call, a file, or return it in a tool's result — results become durable `tool.result` events. `getSecret()`/`getOptionalSecret()` append a `secret.used` audit event on every successful resolution, and `appendEvent()` itself scrubs every vault value out of durable payloads before insert, so an accidental `return { debug: config }` lands redacted rather than leaked. `REQUIRES.hosts` declares (but doesn't enforce) which hosts a skill talks to, shown on its review card alongside static red flags.

**Per-session model/provider**: `PATCH /api/sessions/:id/settings`, not a global config write — only permitted while the session is `IDLE` or `FINISHED` (`app/src/db/sessions.ts`'s `updateSessionSettings`). Picking a model in one conversation never affects another.

**Task/run distinction**: `sessions.trigger` (`chat | scheduled | heartbeat`) tags *why* a run started, not *how* — see ARCHITECTURE.md's "Agent loop" for why `startRun()` is the one entrypoint for all three.

## Conversation model — multi-day, interruptible sessions

Cortex is optimized for long, multi-day autonomous workloads. The conversation model is **not** a simple human-agent-human-agent turn-taking pattern. Both parties can interrupt each other and wait:

```
human-agent-human-agent<couple hours>-agent-agent-human-human-human-agent-agent
```

A message sent mid-run redirects the agent in place — it responds to the new input from where it was, no separate message card, no blocking (see ARCHITECTURE.md's "Steering"). And however the run gets there — a redirect, a dropped connection, the user's laptop sleeping — it must always be interruptible: Stop should work immediately, from any point in a run, not just between tool calls (see "Stopping").

## Resilience — the product principle

A dropped connection, a page reload, or the machine sleeping mid-run must never leave a session stuck looking "in progress" forever with no way to tell what happened, and must never require the user to notice or work around it. The same rule applies sideways, not just across time: what a live SSE update shows and what a plain page reload shows must be the *same* state rendered two ways, never two different truths. When a design choice trades simplicity for this consistency, take the consistency — it's the property that makes the difference between "an agent" and something people actually trust with real tasks. See ARCHITECTURE.md's "Storage" section for how this is implemented today (event-sourcing + reconcile-on-reconnect).

## UI copy — no self-justification

User-facing text states what a thing is or does, never why it was designed that way. If a sentence sounds like it's defending a choice against a hypothetical objection, cut the justification and keep only the fact, or cut the sentence entirely.

Also never point a user at source ("see checkPermission's implementation" is dev-only language). If the explanation is worth giving, give it in plain language inline; don't cite where the real explanation lives.

Before writing *any* UI copy that describes behavior (what auto-runs, what needs approval, what fails open vs. closed), read the function it describes — don't restate a comment's phrasing from memory or adapt nearby prose without checking it against the actual code path. Getting this specific kind of claim wrong is worse than a typo: a user reads it to decide how much to trust the system unattended.

## Thoroughness — fix the pattern, not the named instances

When a user points out a problem on N specific things, check every other instance of that same pattern in the same scope before calling it done — don't stop at the ones named. The instances named in feedback are *examples* pointing at a pattern, not an exhaustive spec — treat them that way, or the user ends up doing the QA pass that should have been done before calling a fix complete.

## Gotchas

- Tool results are capped at the point they become events (`run/toolResultLimit.ts`, via `runToolAndRecordResult`) — a tool that wants the model to see more than `[agent].max_tool_result_chars` should write a file and return a path, not return more. Don't add a second cap inside a tool.
- A text-only `stop` isn't always the end of the run: `run/continuation.ts` may append a `source: "continuation"` user message and loop. Anything that treats "the latest user.message" as what the person asked for must skip that source (and `heartbeat`), as `loop.ts`'s `latestUserText` does.
- `assistant.delta` events are NOT durable input to `buildMessages()` — only `assistant.message` is. Don't reconstruct model context from streaming-chunk events. `assistant.reasoning_delta`/`assistant.reasoning` are the same shape (delta vs. durable final) and get the same treatment — `deleteDeltaRange` and `backfillEventCleanup` clean up both delta types together, and `assistant.reasoning` is never replayed into model context either (display-only; see ARCHITECTURE.md's "Storage" section for why). Don't derive a duration/timing UI value from delta event timestamps for the same reason you can't derive model context from them — the deltas are gone after the turn lands, so anything computed from them will read one way live and a different way on reload; store the computed value on the durable final event instead (see `assistant.reasoning`'s `elapsedMs`).
- The AI SDK's `fullStream` can end silently on an aborted `streamText()` call with nothing thrown — always check `signal.aborted` explicitly after the stream-consuming loop, not only in a catch block (see `run/loop.ts`).
- Gated tool calls execute **serially** — at most one `WAITING_FOR_CONFIRMATION` per session. Don't build a UI or test assuming two pending approvals can coexist.
- The risk classifier only fires for "egress" tool calls (crossing the sandbox's network boundary with a real-world effect) — never for "sandboxed" calls, and never on a session's goal/conversation text, only on the specific call's destination+payload. Browser tools resolve to "egress" only when the session's real, logged-in browser is active (`ToolDef.dynamicTrust`); the default isolated throwaway browser is "sandboxed". Re-derive this from `app/src/permissions/tiers.ts`'s comment before changing it, not from memory.
- `checkPermission` fails closed: any classifier error/timeout must resolve to "not allowed," never "allowed."
- Sessions carry no `mode` at all — the three-tier trust model (`app/src/permissions/tiers.ts`) replaced the `basic|ask|dangerous` ladder outright, so there's nothing per-session left to configure or default.
- `RUNNING` with no live process on boot → reconciled to `ERROR`, never silently resumed (`run/recovery.ts`). `WAITING_FOR_CONFIRMATION` needs no boot-time reconciliation at all — if you find yourself adding one, something upstream is wrong. Boot isn't the only path to this reconciliation: a laptop sleep never restarts the process, so `run/resumeRecovery.ts`'s `reconcileStaleRunningSessions` catches the equivalent case mid-tick, triggered by `scheduler/tick.ts`'s `detectResumeGap` instead of process startup — see ARCHITECTURE.md's "Resilience to network blips" for the full mechanism.
- Secret values must never enter model context or land in the `events` table — `getSecret()` is only reachable from already-approved skill code via `AsyncLocalStorage`, never model-callable.
- `exec` never mounts `data/` — nothing that lives there (vault, `auth.json`, the SQLite DB) is reachable from agent-directed shell. Don't add a mount that changes this without revisiting the "no egress guard" trade-off in ARCHITECTURE.md.
- Skill integrity is checked against a **freshly recomputed** hash at both approve time and load time — never trust a hash value passed in or recorded earlier in the same flow.
- `streamText()`'s `system` param (`run/loop.ts`) is `run/systemPrompt.ts`'s `buildSystemPrompt(sessionId)`, rebuilt fresh every turn (never cached across turns, or hoisted above the while loop) — the connected-services list and Memory's file content can both change mid-conversation. It's small on purpose: identity, the user (if Settings → Identity is set), one sentence per trust tier (pulled from `permissions/tiers.ts`'s own comment, not paraphrased), Memory's current content, and the list of connected MCP servers/model providers — shown verbatim in Settings, with a token-cost estimate next to it. A skill's `SKILL.md` reaches the model through a separate, complementary path: `loadSkill()` appends a `read_skill_notes` pointer onto that skill's tool descriptions instead (see EXTENDING.md's "`SKILL.md`" section) — the system prompt stays global and stable, `SKILL.md` stays per-skill and fetched on demand.
- `Bun.serve`'s default `idleTimeout` (10s) kills long-lived SSE connections the moment they go quiet between events — both `app` and `exec`'s servers set `idleTimeout: 0` deliberately; don't remove it.
- Cookies are `HttpOnly` + `SameSite=Lax`. In production `web` (Caddy) proxies `/api/*` to `app` same-origin, so this is transparent. In dev, `web`'s Vite server talks to `app` directly and really is cross-origin — every `fetch`/`hc()` call still needs `credentials: "include"` there or the session cookie won't be sent.
- All backend routes live under `/api/*` (`app/src/index.ts`), specifically so Caddy can route by prefix without colliding with same-named frontend SPA routes (`/skills`, `/vault`). Adding a new top-level route means it's reachable at `/api/<name>`, not `/<name>` — the frontend client already accounts for this (`web/app/lib/api.ts`'s `.api` unwrap), but a raw `fetch()` or test script hitting the route directly needs the prefix.
- `clientIp()` (`app/src/auth/middleware.ts`) trusts `X-Forwarded-For` only when `CORTEX_TRUST_PROXY=1` is set — don't set it in a deployment without a real, trusted reverse proxy in front of `app`, or an attacker can spoof the header per-request and dodge the login rate limiter entirely.
- Real-browser mode's `cdpTarget()` (`app/src/browser/agentBrowser.ts`) has to DNS-resolve `real_browser.cdp_host` to a bare IP before connecting — Chrome/Chromium's CDP HTTP endpoint rejects any request whose `Host` header isn't `localhost` or a literal IP, which a hostname like `host.docker.internal` isn't.
- `bun test` must be run from the repo root, not `app/`. `bunfig.toml`'s `[test] preload` path (`./app/test/setup.ts`) resolves relative to the current working directory, and that file is what sets `CORTEX_VAULT_PASSWORD` and the rest of the shared test env — invoke it from `app/` instead and nearly every test fails with `CORTEX_VAULT_PASSWORD not set`, which reads like a broken environment but is really just the wrong cwd.
- A provider/classifier `base_url` pointing at a Docker-internal-only host (`host.docker.internal`, a service name on the `cortex-ts` network) only resolves from inside a container. Running `bun test` or an ad hoc script on the bare host against that config makes any real model/classifier call fail to connect — `classify()` then correctly fails closed (`flagged: true`, see "Permissions" above), which surfaces as a spurious test failure rather than a real regression. Check what `data/config.toml` currently points `[model]`/`[classifier]` at before concluding a test failure involving a live call is a code bug.
- `gemma4:e2b` at a 32k context window under `ollama-native` uses ~1.7GB RAM locally and gives reasonable quality — a solid default for resource-constrained local deployments.
- `mock.module()` (bun:test) overwrites the LIVE, already-loaded module's exports, not a fresh copy scoped to the calling test file — confirmed by Bun's own docs ("exports are overwritten") and empirically: `http-request-tool.test.ts` mocking `permissions/tiers.ts`'s `classifyEgress` left it permanently stubbed for every test file that ran afterward in the same `bun test` process, including ones that never import that test file — checkPermission's own internal call to its sibling export `classifyEgress` resolves through that same shared, mutated module object. This hung `permissions.test.ts`'s live-classifier tests indefinitely under the full suite (checkPermission always allowed, so a naive tool-call-emitting mock model there looped forever re-emitting the same call) while passing every time run standalone — a full-suite-only, deterministically-reproducible hang that looked exactly like flaky live-API contention until traced back to this. Any file calling `mock.module()` on a shared module must restore it with `afterAll(() => mock.restore())`, not just at the end of its own describe block's intent — leaving it out doesn't just risk cross-file pollution, it silently breaks *other* files' otherwise-correct tests in a way that's hard to distinguish from real flakiness.
