# Operations

How to use and look after a running Cortex. Commands run in the folder with `compose.yml`.

- **Everyday:** [your own browser](#your-own-browser), [connections](#connections), [web search](#web-search), [environment variables](#environment-variables), [your local network](#your-local-network), [notifications](#notifications)
- **Signing in:** [password](#password), [two-factor](#two-factor), [passkeys](#passkeys)
- **The server:** [where things live](#where-things-live), [storage](#storage), [backups](#backups), [restore](#restore), [secrets key](#secrets-key), [health](#health-and-diagnostics), [a shell in the box](#shell-in-the-box)

## Your own browser

Tasks can use sites you are signed in to, in Chrome, Edge, Brave or another Chromium browser. [Security](security.md#your-own-browser) says what a task can do on a site you allow.

### Connect it

Open Cortex in that browser, over HTTPS or on `localhost`.

1. In Settings, Connections, press Add connection, then Your browser. Name the browser and download the extension.
2. In `chrome://extensions`, turn on Developer mode and drag the zip onto the page. You can then delete the zip.
3. Press Connect when the extension asks. If it does not ask, open that page again and click the Cortex icon in the toolbar.

Keep Cortex open in a tab there while tasks use the browser. A background tab is enough.

### Use it

Choose the browser by name in a task's message box, or in a schedule's form. The task then works only there, and so do its child tasks.

- **Allow a site:** the first time a task needs one, it waits until you press Allow in the extension. That lasts until the tabs using it leave the Cortex group. **Always** keeps it until you remove it. Each subdomain is a site of its own: `example.com` does not include `mail.example.com`.
- **Share a tab:** drag it into the Cortex group, or click the Cortex icon on it and press Share this tab, which also works while a task is running. Then ask a task to use the tab you added.
- **Allow a site ahead,** as for a schedule: share a tab on it, then press Always.
- **Watch:** a tab a task works in has a border, and Cortex's cursor moves to what it clicks. From any device, press Browser in the task to see the page live.
- **Stop:** while a task is working there, click the Cortex icon and press Stop. Nothing more happens there until you press Turn on.
- **Take a tab back:** drag it out of the group, or press Take this tab back. **Remove**, beside a site, takes all its tabs back and ends its permission.

### Fix it

| Problem | Do this |
|---|---|
| A task waits for your browser | Open Cortex in a tab there, signed in, and check that the extension is on. |
| The extension is out of date | Download it again from the connection's row and drag the zip onto `chrome://extensions`. Sites you always allow stay. |
| You reinstalled the extension | On the connection's row, press Connect again. Tasks and schedules stay; allow the sites again. |
| You want it gone | Remove the connection's row, then the extension. |

## Apps

Tasks lists every app a task made for you.

- An app keeps its code and data in `apps/<name>`, and stays when its task or project is deleted. To change it, ask any task.
- An app gets the environment variables of its project. **Move to** changes the project; the app has the new variables once it starts again. If its project is deleted, the app keeps running where it is, with the variables of tasks without a project from its next start.
- **Delete** moves its folder to Trash.

## Connections

Settings, Connections adds a mail account, a calendar link, an MCP server or your own browser. **Available in** on a row sets which projects can use it.

- **MCP server:** enter its address, and any headers it needs. If it asks for a sign-in, press Connect.
- **Rename:** press the pencil on the row. Its tools' names stay as they were made, so rules and schedules keep working.
- **Which calls ask:** each tool on the row can be set to Allow, Ask or Deny. **Always allow** on an approval card sets that tool to Allow; change it back here. [Security](security.md#approvals) lists the defaults.

## Web search

Settings, Connections, Web search sets what `web_search` goes through:

- **Exa**, on its free tier or with your own key.
- **An Ollama Cloud provider**, with the key it already has. Tasks on any model can use it.
- **None**, to search with a connection instead, such as an MCP server.

## Environment variables

Settings, Permissions adds a variable for commands, such as a token.

- Every command, script and app in the projects it is **Available in** gets it.
- A running app gets a new value when it restarts.
- `PORT` is taken: each app gets its own.
- [The agent can read it](security.md#vault-and-secrets), so use a token with little access.

## Your local network

Commands, `web_fetch`, the built-in browser and connections all reach servers on your network.

| Server on | Address to give |
|---|---|
| Another device | Its own, such as `http://192.0.2.20:8123` |
| The computer Cortex runs on | `http://host.docker.internal:<port>`, not `localhost`. On Linux the server must listen on more than `127.0.0.1`. |

[Your own browser](#your-own-browser) opens neither `localhost` nor IP addresses.

## Notifications

Turned on per device in Settings, Notifications, over HTTPS or localhost. iPhone and iPad deliver them only to Cortex added to the Home Screen.

"This browser's push service is off or missing" means the browser has no push service to subscribe with:

- Brave: turn on Use Google services for push messaging in `brave://settings/privacy`, then relaunch.
- Chromium builds without Google services, such as ungoogled-chromium and plain Chromium: no push service; use Chrome, Edge, Firefox or Safari.

"The browser's push service dropped this device" after Send a test: turn notifications off and on again on that device.

## Password

```sh
docker compose exec core cortex password show    # the generated one, until the first sign-in
docker compose exec core cortex password reset   # a new one, printed; signs every device out
docker compose exec -T core cortex password set  # reads a new one from stdin; signs every device out
```

## Two-factor

In Settings, Account, with the password and a current code (or a recovery code):

- **New codes** replaces all 8 recovery codes; the old ones stop working.
- **Turn off**, then **Set up**, moves two-factor to a new authenticator app.

Lost both the app and the recovery codes:

```sh
docker compose exec core cortex two-factor off   # sign in with the password, then set it up again
```

Funnel needs two-factor, so this also switches Tailscale from Funnel to Serve. The terminal cannot show a code: shell access to the server is already the way back in.

## Passkeys

Added, renamed and removed in Settings, Account. Each works only on the address it was made on. Lost or stolen device:

```sh
docker compose exec core cortex passkeys clear   # removes every passkey; the password still signs in
```

## Where things live

| Volume | Holds |
|---|---|
| `data` | `cortex.db` (every row and the event log), `secrets-key` when `CORTEX_SECRETS_KEY` is unset, `initial-password` until the first sign-in, `backups/` |
| `work` | The workspace: files of projects, tasks and apps, job logs, Trash |
| `skills` | Skill folders; core writes them (Settings, Memories & skills, including a suggested skill kept there), the box reads them at `/work/skills` |
| `boxkey` | The token core and the box share |
| `tsstate`, `tssocket`, `tsserve` | The Tailscale sidecar's state, socket and serve config |

Volume names carry the Compose project name, by default the folder's name: `cortex_data` and so on.

To keep `data`, `work` or `skills` in a folder on the host instead, such as on a data drive that is backed up, set `CORTEX_DATA_DIR`, `CORTEX_WORK_DIR` or `CORTEX_SKILLS_DIR` in `.env`. The containers run as root, so any folder works. To move a running install:

1. In Settings, Storage, choose Back up now, then copy it out: `docker compose cp core:/data/backups ./cortex-backups`.
2. `docker compose down`, set the folders in `.env`.
3. `docker compose run --rm -v "$PWD/cortex-backups/<file>.tar:/in.tar:ro" restore /in.tar`, then `docker compose up -d --wait`.

A host backup cannot read `cortex.db` while core runs, and a copy of the file may be caught mid-write. Exclude `cortex.db*`, and either keep `backups/`, whose nightly backups are consistent, or have the host backup first run `docker compose exec core cortex db copy /data/<file>.db` and take that file. Delete the old copy first, since it never overwrites one. Only the user core runs as (root in the containers) can open the data folder, so run the host backup as root.

## Storage

Settings, Storage shows the workspace's size, each project's size, the use of the disk the workspace is on against a warning threshold, Trash and backups. Deleted folders stay in Trash for the days set in Settings, Limits.

## Backups

Settings, Storage, Back up now writes one file; a nightly backup is made once a day, counted from the last one, and the newest are kept (Settings, Limits, Nightly backups kept). Manual backups stay until deleted. Each is one tar in `backups/` in the data volume:

- `cortex.db`, copied with `VACUUM INTO`;
- `secrets-key`, when the secrets key is in the data volume;
- `skills.tar` and `workspace.tar.gz`;
- `manifest.json` with the version and time.

Backups are not encrypted: the database inside, with tasks, memories and mail text, is readable. Only saved keys and tokens are sealed, and in a backup that holds `secrets-key` they open too. Store backups privately either way; with `CORTEX_SECRETS_KEY` set, they hold no key.

To copy backups off the machine:

```sh
docker compose cp core:/data/backups ./cortex-backups
```

Settings, Storage also downloads a single backup.

Ollama models and the Tailscale sidecar's state are not in backups: pull the models and sign the sidecar in again.

## Restore

With Cortex stopped, restore one backup file from the data volume:

```sh
docker compose down
docker compose run --rm restore /data/backups/cortex-<time>-<kind>.tar
docker compose up -d --wait
```

The restore backs up what is there first (`pre-restore`), refuses a backup from a newer version, and refuses while core is running. A backup made outside the volume goes in first with `docker compose run --rm -v "$PWD/file.tar:/in.tar:ro" restore /in.tar`. The restore says whether the saved keys and tokens in the backup open: with its own `secrets-key`, or with `CORTEX_SECRETS_KEY`.

## Secrets key

Provider keys, connection sign-ins, environment variables, the two-factor secret and the push key are sealed with one key, in one place:

- `secrets-key` in the data volume, made at the first start. Backups and copies of the data folder hold it.
- `CORTEX_SECRETS_KEY` in `.env`, kept out of the data volume and its backups. Set it when backups leave the machine.

Never both. At each start, a set `CORTEX_SECRETS_KEY` wins: when only `secrets-key` opens the data, everything is sealed again under the variable and the file is removed. This is also how to move to the variable, or to a new one: put the key the data last ran with in `data/secrets-key`, set the new variable, start.

On a new host, restore a backup or copy the data folder, then start with the same `CORTEX_SECRETS_KEY` as before, or with none when the backup holds `secrets-key`.

When nothing it has opens the data, core does not start and says which key it needs. With the key lost for good, stop Cortex and run `docker compose run --rm --entrypoint cortex restore secrets forget`: it clears every saved key and token, turns two-factor and push off, and the next start makes a new key. Add the keys and sign-ins again in Settings; a calendar link is removed and added again.

## Health and diagnostics

- `GET /api/health/live`: core answers.
- `GET /api/health/ready`: the database and the box answer (503 otherwise).
- `cortex health` is the image's health check: core answers on its admin socket, or in a box container the box daemon answers. `docker compose up -d --wait` returns only once both containers are healthy, and `docker compose ps` shows each one's health.
- `docker compose logs core` (or `box`) shows what went wrong.
- **Export**, in a task's menu, saves the conversation as Markdown, with its reasoning and tool calls if you choose, or as JSON with everything recorded in it and its child tasks: messages, reasoning, tool calls with their results, approvals and token counts. The file holds what the task read, so look through it before sharing.
- Settings, General shows versions, reachability of the box, models and the sidecar, sizes and the last backup. Copy diagnostics copies names and statuses only, never secret values; read it before sharing.

## Shell in the box

The box holds the workspace and runs every command a task starts. To look around or fix something by hand:

```sh
docker compose exec box bash                     # a shell in /work, as root
docker compose exec -w /work/tasks/<id> box bash
```

Changes made here are not in any task's log.
