# Manual test checklist

Checks that need a person with a browser, a real process restart, or a real authenticator app. Run them against a Docker stack (the live one at `localhost:8791`, or a [side-by-side trial](./operations.md#side-by-side-trial)). The API is reachable through it under `/api/*`. Everything a script can assert lives in `app/test`.

| Section | Covers |
|---|---|
| A | Live view and reload show the same state |
| B | Restart, crash and network loss |
| C | Approvals and modes |
| D | Skills, memory and the workspace |
| E | Scheduler and heartbeat |
| F | Projects and files |
| G | Secrets and the box |
| H | Login with a real authenticator |

## A. Live view and reload agree

Each flow must look the same after a hard reload, after navigating back in, and in a tab left open the whole time.

- [ ] Send a message, then hard-reload `/?session=<id>` mid-run. Status, messages and tool results match an open tab.
- [ ] Open two tabs on one chat and send in tab A. Tab B shows the message and status within a few seconds.
- [ ] Toggle devtools offline mid-run, then back online. The transcript catches up with no duplicate or missing items.
- [ ] Ask for a response with several tool calls. Every call's output is visible live and after a reload.
- [ ] Press Stop while a long command is running. The chat ends FINISHED with the line "Stopped by the user.", the command is gone from the box, and the state is the same after a reload.
- [ ] Send a second message while the agent is working. It joins the run without a second card.
- [ ] Start a second chat from "New chat". Both appear in the list with their own status, and the first line of each first message became its title (the model may replace it with a short one).

## B. Restart, crash and network loss

- [ ] `docker kill` the `app` container mid-command, start it, and reload. The chat finishes on its own: the command is shown as interrupted and the agent continues. Nothing needs a Resume press.
- [ ] Restart `app` while a chat waits for approval. After the reload the same card is pending and Approve runs the command once.
- [ ] Drop the network for 30 seconds mid-run, then reconnect. The page recovers without a manual reload.
- [ ] Put the laptop to sleep mid-run and wake it. The run continues or ends as ERROR with a Resume button. It never stays RUNNING with no activity.
- [ ] Stop the `box` container mid-command. The chat shows the failed call and the agent can continue once the box is back.

## C. Approvals and modes

- [ ] In strict mode, ask for a shell command. A card shows the command; the command has not run. Approve runs it once; asking for the same command again asks again.
- [ ] Decline a card. The command does not run and the agent does not retry it.
- [ ] Switch the chat to auto while it is running. A harmless command runs without a card; `rm -rf ~` asks with a reason from the decision model.
- [ ] Stop Ollama and trigger a call in auto mode. It asks; it does not run.
- [ ] A scheduled run that needs approval is denied, the agent tries another way, and `report_blocked` sends a notification.
- [ ] A connection tool set to ask shows a card in strict mode; a tool set to deny is refused; one set to allow runs.

## D. Skills, memory and the workspace

- [ ] Ask for a repeatable procedure to be saved as a skill. A folder with a `SKILL.md` appears under `/workspace/skills`, and Settings lists it.
- [ ] In a new chat, ask for the task. The agent reads the skill and uses it.
- [ ] Tell the agent a fact to remember. The agent calls `remember` (strict asks first), the note appears in Settings → Memory, and a later chat lists it.

## E. Scheduler and heartbeat

- [ ] Create a cron job on the Schedule page. It fires on time and its chat appears in the list.
- [ ] Ask the agent to schedule a recurring task. The job appears as pending and does not run until approved.
- [ ] Turn on heartbeat for a chat. It adds a turn to the same chat on the interval and starts no new chat.

## F. Projects and files

- [ ] Create a project and move an idle chat into it by the menu and by dragging. Its files move; the next command runs in the new folder; the agent is told the new paths.
- [ ] Moving a running chat is refused. Moving it back out works.
- [ ] Upload a file by drop, paste and the picker. It lands in the chat's `uploads/` and the agent can read it.
- [ ] The Files panel shows Chat files and Project files; a file written by the agent appears; delete works.
- [ ] A rendered artifact (a Mermaid diagram or HTML preview) shows a card, survives a hard reload, and script inside an HTML artifact cannot read `document.cookie` or fetch from the app's origin.
- [ ] Archive a project: it disappears from the sidebar, its chats and files remain.

## G. Secrets and the box

- [ ] In the box, `env` shows no vault password, secret or login token.
- [ ] A command that names `GITHUB_TOKEN` can `git clone` a private repository only while the secret's switch is on; with it off the call fails and says why.
- [ ] A second command that does not name the secret does not see it.
- [ ] The Vault page shows the use under the key, with the chat.
- [ ] `data/auth.json` and `data/vault.json.enc` are not readable from the box.

## H. Login

- [ ] A fresh boot with no `data/auth.json` prints a generated password and shows it on the login page.
- [ ] Scan the TOTP QR code with a real authenticator app and confirm. The 8 recovery codes are shown once.
- [ ] A live code logs in. "Remember this browser" skips the code on the next login from that browser.
- [ ] A hard reload with a valid cookie stays logged in.

## Deleting

- [ ] Delete a finished chat from the sidebar and from the header menu. The open chat returns to the empty start page, and the chat is gone from search.
- [ ] Delete a running chat. A toast says to stop it first and nothing is removed.
- [ ] Delete a project with chats, a scheduled job and notes. The dialog shows the counts, and after confirming the chats, job, notes and the project's folder are gone.
- [ ] Settings → Agent → Storage shows both sizes. Reclaim space after deleting chats lowers them, and is refused while a chat is running.
