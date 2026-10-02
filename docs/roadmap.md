# Roadmap

Open work only. Delete an item when it ships.

| Area | Items |
|---|---|
| Agents | Sub-agents, heartbeat gates |
| Scheduler | Retry backoff, webhooks, failure notifications |
| Safety | Classifier retry, skill integrity signal in chat, skill sandboxing |
| Product | Home page, wakeup unification, first-run flow, reproducibility |
| Storage | Git-backed memory, archive instead of delete, rotatable secrets |

## Near term

- **Sub-agents.** A lead agent delegates to specialised peers in parallel. Nothing exists yet.
- **Heartbeat gates.** `app/src/scheduler/heartbeat.ts` has no active hours and no busy check, so a beat fires whenever its interval elapses and the session is not running or waiting.
- **Scheduled-job retry backoff.** A retryable failure is retried once, 30 minutes later (`RETRY_DELAY_MS` in `app/src/scheduler/tick.ts`). It should back off and escalate, for example 5, 15 and 30 minutes.
- **Scheduler output.** Webhook delivery of a job's result and failure notifications.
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
2. **One wakeup primitive.** Replace cron jobs and the per-session heartbeat with a single `wakeup` carrying a reason and a source. Check cheap static conditions before spending a model call: still enabled, inside quiet hours, anything pending.
3. **First-run flow.** Name, timezone and provider in three fields, one-click connectors, routine templates.
4. **Skill sandboxing.** Skills run inside the `app` process. Run them in a Bun `Worker` without `fs` or `net`, enforce `REQUIRES.hosts` at that boundary, and add `vaultFetch(url, { auth: { secret, as } })` so skill code holds a secret's name and never its value.
5. **Git-backed memory.** Memory is one flat markdown file (`app/src/memory/memory.ts`) injected in full every turn. Missing: a repo where each agent edit is a commit, a `pinned/` directory that stays in the prompt, and retrieval for the rest.
6. **Reproducibility.** Write a `run.manifest` event at the start of each run: provider, model, effort, tool list with source and hash, relevant config, system prompt text, memory hash. A past run currently shows only the session's current settings.
7. **Settings for file-only knobs.** Rotate the vault password and `EXEC_TOKEN` from Settings. Detect `CORTEX_TRUST_PROXY`, `CORTEX_COOKIE_SECURE` and `CORTEX_PUBLIC_URL` from the request. Make retention archive (keep a summary and manifest, drop bulk payloads) instead of deleting in `pruneSessionsOlderThan` (`app/src/sessions/lifecycle.ts`), and run it on a timer, not only at boot.
8. **Hosted mini-apps.**
