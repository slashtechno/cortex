# Roadmap

Open work only. Delete an item when it ships.

| Area | Items |
|---|---|
| Agents | Sub-agents, heartbeat gates |
| Scheduler | Result webhooks |
| Safety | Classifier retry, skill integrity signal in chat |
| Product | Home page, wakeup unification, first-run flow, reproducibility |
| Storage | Git-backed memory, archive instead of delete, rotatable secrets |

## Near term

- **Sub-agents.** A lead agent delegates to specialised peers in parallel. Nothing exists yet.
- **Heartbeat gates.** `app/src/scheduler/heartbeat.ts` has no active hours and no busy check, so a beat fires whenever its interval elapses and the session is not running or waiting.
- **Scheduler output.** Webhook delivery of a job's result. Failures and waiting approvals already notify (`[notifications]`).
- **Classifier retry.** `callAuxModelObject` in `app/src/classifier/auxModel.ts` throws when the model skips its forced result tool. The call fails closed, which is correct, but one bounded retry would cut spurious pauses.
- **Skill integrity in chat.** A skill that fails its hash check is flagged on `/skills` but silently missing from chats. Chats need a visible signal.
- **Model capability gaps.** Context window and vision come from models.dev, matched by provider `base_url` (`app/src/models/modelsDev.ts`). A model missing from the catalog has an unknown context window, so history is not trimmed for it, and its vision support reads as unsupported. Only `ollama-native` providers have a live fallback for the context window.

## Larger phases

In rough dependency order.

1. **Home page.** The app opens straight to chat.
   - A "needs you" list: sessions waiting for approval across the install.
   - A "while you were away" list: recent finishes with a one-line summary.
   - Web Push for both. The PWA service worker exists (precache only), but no push subscription code does.
   - Failure cards with a one-click fix: rejected API key, revoked MCP OAuth, a skill changed on disk, a newer image.
2. **One wakeup primitive.** Cron jobs and the per-session heartbeat share one run-outcome and failure policy (`scheduler/outcome.ts`). Still open: one `wakeup` store replacing the `jobs` table and the `sessions.heartbeat_*` columns, which touches the shared `Session` type, the web app and `sessions.job_id`.
3. **First-run flow.** Name, timezone and provider in three fields, one-click connectors, routine templates.
4. **Git-backed memory.** Memory is a list of entries (`app/src/memory/memory.ts`) all injected every turn. Missing: a repo where each agent edit is a commit, a `pinned/` directory that stays in the prompt, and retrieval for the rest.
5. **Reproducibility.** Write a `run.manifest` event at the start of each run: provider, model, effort, tool list with source and hash, relevant config, system prompt text, memory hash. A past run currently shows only the session's current settings.
6. **Settings for file-only knobs.** Rotate the vault password and `EXEC_TOKEN` from Settings. Detect `CORTEX_TRUST_PROXY`, `CORTEX_COOKIE_SECURE` and `CORTEX_PUBLIC_URL` from the request. Make retention archive (keep a summary and manifest, drop bulk payloads) instead of deleting in `pruneSessionsOlderThan` (`app/src/sessions/lifecycle.ts`), and run it on a timer, not only at boot.
7. **Hosted mini-apps.**
