# Post-refactor roadmap

Supersedes `FUTURE.md` and `TEMP_REFACTOR_DUMP.md` — both deleted; what they described as
"today" is now either shipped (see git history for the 2026-09-18 refactor commits) or listed
below as still open. Scratchpad only: prune an item the moment it's done rather than marking it
done in place.

## Near-term, self-contained

- **Sub-agents** — multiple specialized agents coordinating, a lead agent delegating to peers in
  parallel. Not started.
- **Heartbeat**: active hours (skip off-hours) and busy detection (defer while other work is
  running) — the heartbeat itself is per-session with real context-window-based trimming already
  (`app/src/scheduler/heartbeat.ts`, `run/messages.ts`), just missing these two gates.
- **Scheduled-job retry backoff is still flat** — a hung job's model call retries once, ~30
  minutes later (`scheduler/tick.ts`'s `RETRY_DELAY_MS`), regardless of how many times it's
  failed. Should back off faster and escalate (5m, 15m, 30m) instead of a fixed interval.
- **Scheduler**: webhook delivery for a job's output, failure notifications. (Per-job model/
  reasoning-effort override already shipped — `scheduler/jobs.ts`'s `provider`/`model`/
  `reasoning_effort` columns, wired into the create/edit UI.)
- **Classifier occasionally fails closed on a working call**: `callAuxModelObject`
  (`app/src/classifier/classify.ts`) throws if the nano classifier model doesn't invoke its
  forced result tool at all (distinct from a real timeout/network error) — observed empirically.
  Correctly fails closed today (`flagged: true`), but a single bounded retry before giving up
  would cut spurious pauses without weakening the fail-closed guarantee.
- **`spawn_process`/`list_processes`/`kill_process` stay intentionally narrow** — spawn/list/kill
  and now a UI to see and kill them (`ProcessesPanel.tsx`) are covered. Naming, TTL/cleanup, and
  reverse-proxying a spawned process (e.g. a stable URL for a throwaway dev server) are still
  deliberately left for a future self-authored skill, not core.
- **Skill edited on disk after approval** still just refuses to load and logs to console
  (`skills/registry.ts`) — chat silently has fewer tools with no user-visible signal. Blocked on
  the Home page below (this is exactly the kind of thing a Home card is for).
- **Model capability detection depends on models.dev coverage** (documented limitation, not a
  bug): `models/discovery.ts`'s context-window and vision detection come from the models.dev
  catalog, matched by provider `base_url`. A provider or model missing from that catalog gets
  "undetected" — history trimming is skipped for it (not guessed) and vision reads as
  unsupported (no prefix-list fallback, removed on purpose).
- **Connectors**: don't build one-off integrations by hand — that's the skill engine's job
  (`getSecret` + skill propose/approve on top of the MCP client primitive). Only reconsider
  shipping a default MCP server if broad enough demand shows up.

## Big remaining phases, roughly in dependency order

1. **Home page** — doesn't exist yet; the app opens straight to chat. This is the biggest single
   gap, and most of what follows depends on it existing:
   - "Needs you" (sessions in `WAITING_FOR_CONFIRMATION` across the whole install, not just the
     one you're in) and "While you were away" (recently finished, one-line agent-written summary)
   - Web Push (the PWA plumbing is already installed) for "needs you" / "routine finished"
   - Failure cards with a one-click fix: API key rejected, MCP OAuth revoked, skill changed on
     disk, image update available against the git remote
2. **Routines/Follow-ups unification** — collapse cron jobs plus the unused per-session heartbeat
   toggle (zero enabled in the live DB) into one `wakeup` primitive carrying a reason and a
   source. Gate every wakeup with cheap static checks before spending a token (still enabled,
   inside quiet hours, anything actually pending) — today's heartbeat has no such gate.
3. **First-run flow** — name/timezone/provider in three fields, one-click connectors, routine
   templates.
4. **Full secrets rewrite** — the two-day "cheaper first step" (output scrubbing, `secret.used`
   audit trail, declared-but-unenforced `REQUIRES.hosts`, static red flags on the review card) is
   done. Still open: run skills in a Bun `Worker` with no `fs`/`net`, enforce the declared host
   list at the runtime boundary instead of trusting the declaration, and `vaultFetch(url, {
   auth: { secret, as } })` so `app` injects the header and skill code only ever holds a secret's
   *name*.
5. **Git-backed memory** — today's Memory (`app/src/memory/memory.ts`) is a single flat markdown
   file, not the git-backed design originally described: a small repo where every agent edit is a
   commit, a `pinned/` directory stays in the prompt, and everything else stays out of context
   until retrieved. The flat-file version gets the core benefit (cross-session recall) out of a
   mechanism the codebase already has; history, diffs, and partial retrieval are still open.
6. **Reproducibility** — a `run.manifest` event at the start of every run (provider, model id,
   effort, tool list with source/hash, the config snapshot that mattered, system prompt text,
   memory hash). Today a past task only shows the session's *current* settings, which can change
   after the fact.
7. **Remaining file-only knobs**: vault password and exec-token rotation as first-class Settings
   operations instead of unrotatable `.env` values; `CORTEX_TRUST_PROXY`/`CORTEX_COOKIE_SECURE`/
   `CORTEX_PUBLIC_URL` auto-detected from the request instead of env-only; the retention sweep
   (`db/sessions.ts`'s `pruneSessionsOlderThan`) currently hard-deletes past `retention_days` —
   should archive (keep summary + manifest, drop bulk payloads) instead.
8. **Visual redesign** — deliberately last.
9. **Hosted mini-apps.**
