# Cortex — Test Checklist

End-to-end behavior tests for the running TS/Bun stack (localhost:8791 for the UI — `web`/Caddy is the only published port; `app`'s API is reachable through it at the same origin under `/api/*`, not published separately), driven by hand or with a browser automation tool. Only flows that catch bugs in the target use cases or in the resilience principle ("just works" across network blips, sleep, restart). See ARCHITECTURE.md for how things work, AGENTS.md for product principles.

## A. Event log — live and reload must agree

The single largest class of past bugs, and the thing the event-sourcing rewrite exists to fix. Every chat flow must look identical whether the page was reached by hard reload or by client-side nav, or was open in a tab the whole time.

- [ ] Send a message, then **hard-reload** `/?session=<id>` mid-run — UI state matches what a tab that was open the whole time shows: same status badge, same message list, same tool call results
- [ ] Two browser tabs on the same session — send in tab A, tab B reflects the new message + status within one SSE tick
- [ ] Kill the SSE connection mid-run (devtools offline toggle), restore it — reconnect resumes from `Last-Event-ID`, no duplicate or missing events in the rendered transcript
- [ ] Ask for a multi-tool-call response — every tool call's result is visible, not just the last one, not just live but missing on reload
- [ ] Click Stop while a long tool is genuinely executing — the run reaches `ERROR` within ~1s, both live and after a reload show the same terminal state
- [ ] Open the "Chats" list, start a second conversation via "New chat" — both sessions are listed with distinct status, switching between them via the list (not the URL bar) shows each one's own messages, and the first session's first message became its title in the list
- [ ] Ask a reasoning-capable model a question that triggers thinking — the live "Thinking…"/"Thought for Ns" bubble collapses to the same "Thought for Ns" label after a hard reload, not a different number (caught once as a real bug: the duration was being re-derived from `assistant.reasoning_delta` timestamps, which don't survive past the turn — see `assistant.reasoning`'s `elapsedMs`)

## B. Survival — restart, crash, network blips

- [ ] Mid-run: `kill -9` the `app` process, restart it, reload the session. Status shows `ERROR` with a `session.interrupted` event, not a zombie stuck on `RUNNING` forever
- [ ] A session sitting at `WAITING_FOR_CONFIRMATION` survives an `app` restart with **no** special handling needed — reload shows the same pending approval, resolvable exactly as before the restart (this is the concrete regression test for the old interrupt-race bug)
- [ ] Drop the network for 30s mid-run, reconnect — the UI recovers on its own, no manual reload required
- [ ] Change a session's mode, hard-reload — the new mode is still shown (persisted, not client-only state)

## C. Tools, skills, and the agent's own improvement

- [ ] **Skill proposal**: ask for a new capability. The agent produces a pending proposal, NOT a self-installed skill — `/skills` shows the full source, not just metadata
- [ ] Approve a proposal via the actual UI — it moves to approved and is callable on the very next message, no restart
- [ ] Reject a different proposal — it's gone from the proposed list, no trace left behind
- [ ] Hand-edit a file under `data/skills/<name>/` after approval, then trigger a reload of the skill registry (restart `app`) — it refuses to load with an integrity error, and the agent can't call its tools
- [ ] A skill calling `getSecret()` for a name it did NOT declare in `REQUIRES.secrets` is denied, even if that secret exists in the vault

## D. Autonomy — scheduler, background, heartbeat

- [ ] Create a cron job via the Schedule UI — it fires at the configured time, runs in the background, and its session shows `trigger: "scheduled"`
- [ ] Ask the agent to schedule a recurring task (`schedule_task` tool) — the resulting job runs at the CREATING session's mode, not whatever the global default is later
- [ ] Jobs persist across an `app` restart (`kill -9`, `docker compose up`, `/jobs` still lists them)
- [ ] Enable heartbeat on a chat session (UI toggle or `set_heartbeat` tool) — it fires a "continue" turn in that SAME session on the configured interval, doesn't spawn a separate session
- [ ] A session with heartbeat enabled that's `RUNNING` or `WAITING_FOR_CONFIRMATION` when a beat is due does NOT get driven through — the beat is skipped, not queued or forced
- [ ] Delete a job — it stops firing and disappears from the list

## E. Permissions and isolation

A single bypass here = the whole trust model is broken.

- [ ] From `exec`, `env` does NOT contain `CORTEX_VAULT_PASSWORD`, any vault secret, or an auth session token
- [ ] `exec` has no `data/` mount at all — a `workspace_exec` call trying to read `data/auth.json` or `data/vault.json.enc` fails, not just returns empty
- [ ] Basic-mode session: a tool with a non-null `capability` is not even present in the model's tool list (not just refused when called)
- [ ] Ask-mode session: a gated tool call pauses with `WAITING_FOR_CONFIRMATION`, an `approval.requested` event, and a visible banner; "allow this session" makes the next call in the same bucket skip the pause
- [ ] Ask-mode: two gated calls requested in the same turn still resolve to at most one pending confirmation at a time (serial, not parallel) — check the events table shows no more than one unresolved `approval.requested` per session at any point
- [ ] Dangerous-mode session: an action the classifier judges real-world irreversible still pauses for approval, even though the mode itself has no other friction
- [ ] Kill the classifier's endpoint (or point it at something unreachable) and trigger a dangerous-mode call that should be classifier-checked — it fails closed (denied), not open

## E2. Files — three surfaces, don't let them blur

See ARCHITECTURE.md's "Files: three surfaces" — the failure mode here is silent data crossing a boundary it shouldn't (another session's files, or a scratch file leaking into the user-visible panel).

- [ ] Upload a file, then ask the agent to write one with `session_files_write` — both appear together in the files panel, indistinguishable except for a "user"/"agent" badge
- [ ] `session_files_write` with `path: "../../etc/passwd"` (or any `..` escape) fails, not silently resolved elsewhere
- [ ] A file written with `workspace_write` in session A is readable via `workspace_read` from session B — confirms the shared-sandbox behavior is real, not just documented (i.e. don't "fix" it as a bug without revisiting the architecture doc first)
- [ ] A file written with `session_files_write` in session A is NOT reachable from session B's `session_files_*` tools without going through `session_files_read_other_session` (and that pauses for approval in ask mode, same as any other gated capability)
- [ ] `render_artifact` output (a mermaid diagram, an HTML preview) shows a card in the chat, survives a hard reload of that session, but does NOT appear in the files panel
- [ ] `session_files_write` with `display: true` shows the same kind of card AND appears in the files panel; `display: false` (default) only does the latter
- [ ] An HTML/SVG artifact card's iframe cannot read `document.cookie` or make a same-origin fetch to the app (open devtools inside the iframe, or add a script that tries and reports back) — confirms the sandbox has no `allow-same-origin`
- [ ] `search_chats` in basic mode: the tool isn't in the model's tool list at all; in ask mode, the first call pauses for approval and later calls in the session don't

## F. Auth

- [ ] Fresh boot with no `data/auth.json`: a random password is generated and logged, and the login page displays it once
- [ ] Wrong password is rejected; 5 wrong attempts from the same IP within 15 minutes gets rate-limited (429), a different IP is unaffected
- [ ] Enable TOTP: scanning the QR/entering the secret into an authenticator app and confirming issues 8 recovery codes shown once
- [ ] Login now requires a TOTP code; a valid live code succeeds, an invalid one is rejected
- [ ] A recovery code logs in once, then is rejected on reuse
- [ ] "Remember this browser" set on a TOTP login lets a subsequent login from the same browser skip the TOTP prompt (password still required), until the 30-day trust cookie expires
- [ ] Sign out revokes the session — the cookie no longer authenticates any request
- [ ] A hard reload with a valid session cookie stays logged in — no re-prompt
