# Manual test checklist

Checks that need a person with a browser, a real process restart, or a real authenticator app. Run them against the Docker stack at `localhost:8791`. The API is reachable through it under `/api/*`. Everything a script can assert lives in `app/test`.

| Section | Covers |
|---|---|
| A | Live view and reload show the same state |
| B | Restart, crash and network loss |
| C | Skills in the UI |
| D | Scheduler and heartbeat in the UI |
| E | Trust tiers and isolation |
| F | Files and artifacts |
| G | Login with a real authenticator |

## A. Live view and reload agree

Each flow must look the same after a hard reload, after navigating back in, and in a tab left open the whole time.

- [ ] Send a message, then hard-reload `/?session=<id>` mid-run. Status badge, messages and tool results match an open tab.
- [ ] Open two tabs on one session and send in tab A. Tab B shows the message and status within a few seconds.
- [ ] Toggle devtools offline mid-run, then back online. The transcript catches up with no duplicate or missing events.
- [ ] Ask for a response with several tool calls. Every call's result is visible live and after a reload.
- [ ] Press Stop while a long tool is running. The session reaches `ERROR` within about a second, with the same state after a reload.
- [ ] Start a second chat from "New chat". Both appear in the list with their own status and messages, and the first message of each became its title.
- [ ] Ask a reasoning model a hard question. The "Thought for Ns" label after a hard reload shows the same number as it did live.

## B. Restart, crash and network loss

- [ ] `kill -9` the `app` process mid-run, restart, and reload. The session shows `ERROR` with an interruption event, not `RUNNING`.
- [ ] Restart `app` while a session waits for approval. After the reload the same approval is pending and works.
- [ ] Drop the network for 30 seconds mid-run, then reconnect. The page recovers without a manual reload.
- [ ] Put the laptop to sleep mid-run and wake it. The session ends as `ERROR` or continues. It never stays `RUNNING` with no activity.

## C. Skills

- [ ] Ask for a new capability. The agent proposes a skill, and `/skills` lists it as pending with every file visible.
- [ ] Approve it in the UI. Its tools work on the next message with no restart.
- [ ] Hand-edit a file in `data/skills/<name>/`, then reload `/skills`. The skill is flagged as failing its integrity check and the agent no longer has its tools. Repair makes it load again.
- [ ] Open a skill that declares secrets and hosts. The review shows them, and red flags appear for a source that imports `fs`.

## D. Scheduler and heartbeat

- [ ] Create a cron job on the Schedule page. It fires on time and its session appears in the chat list.
- [ ] Ask the agent to schedule a recurring task. The job appears as pending and does not run until approved.
- [ ] Turn on heartbeat for a chat session. It adds a turn to the same session on the interval and starts no new session.

## E. Trust tiers and isolation

A bypass here breaks the trust model.

- [ ] In a sandbox shell, `env` shows no vault password, vault secret or login token.
- [ ] A sandbox shell cannot read `data/auth.json` or `data/vault.json.enc`. The read fails.
- [ ] A sandbox request to a host off the allowlist is denied (HTTPS) or classified (plain HTTP). Denials appear under Settings → Sandbox.
- [ ] An egress call the classifier flags pauses the session with an approval banner. Approve and Deny both work.
- [ ] Two gated calls in one turn show one pending approval at a time.
- [ ] Point `[classifier]` at an unreachable endpoint and trigger an egress call. It is denied, not allowed.

## F. Files and artifacts

- [ ] Upload a file, then ask the agent to write one with `session_files_write`. Both appear in the files panel, marked by who created them.
- [ ] A `workspace_write` in one session is readable with `workspace_read` from another.
- [ ] A rendered artifact (a Mermaid diagram or HTML preview) shows a card in the chat, survives a hard reload, and is absent from the files panel.
- [ ] `session_files_write` with `display: true` shows a card and a files-panel entry. Without it, only the entry.
- [ ] Script inside an HTML artifact cannot read `document.cookie` or fetch from the app's origin.

## G. Login

- [ ] A fresh boot with no `data/auth.json` prints a generated password and shows it on the login page.
- [ ] Scan the TOTP QR code with a real authenticator app and confirm. The 8 recovery codes are shown once.
- [ ] A live code logs in. "Remember this browser" skips the code on the next login from that browser.
- [ ] A hard reload with a valid cookie stays logged in.
