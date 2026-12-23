# Operations

Commands run in the folder with `compose.yml`.

## Where things live

| Volume | Holds |
|---|---|
| `data` | `cortex.db` (every row and the event log), `secrets-key` when `CORTEX_SECRETS_KEY` is unset, `initial-password` until the first sign-in, `backups/` |
| `work` | The workspace: project and task folders, job logs, Trash |
| `skills` | Skill folders; core writes them (Settings, Skills, including a suggested skill kept there), the box reads them at `/work/skills` |
| `boxkey` | The token core and the box share |
| `tsstate`, `tssocket`, `tsserve` | The Tailscale sidecar's state, socket and serve config |

Volume names carry the Compose project name, by default the folder's name: `cortex_data` and so on.

To keep `data`, `work` or `skills` in a folder on the host instead, such as on a data drive that is backed up, set `CORTEX_DATA_DIR`, `CORTEX_WORK_DIR` or `CORTEX_SKILLS_DIR` in `.env`. The containers run as root, so any folder works. To move a running install:

1. In Settings, Storage, choose Back up now, then copy it out: `docker compose cp core:/data/backups ./cortex-backups`.
2. `docker compose down`, set the folders in `.env`.
3. `docker compose run --rm -v "$PWD/cortex-backups/<file>.tar:/in.tar:ro" restore /in.tar`, then `docker compose up -d --wait`.

A host backup cannot read `cortex.db` while core runs, and a copy of the file may be caught mid-write. Exclude `cortex.db*`, and either keep `backups/`, whose nightly backups are consistent, or have the host backup first run `docker compose exec core cortex db copy /data/<file>.db` and take that file. Only the user core runs as (root in the containers) can open the data folder, so run the host backup as root.

## Backups

Settings, Storage, Back up now writes one file; a nightly backup is made once a day, counted from the last one, and the newest nightly backups are kept (`backupsKept` in Settings, Limits; 7 recommended). Manual backups stay until deleted. Each is one tar in `backups/` in the data volume:

- `cortex.db`, copied with `VACUUM INTO`;
- `secrets-key`, when the secrets key is in the data volume;
- `skills.tar` and `workspace.tar.gz`;
- `manifest.json` with the version and time.

Backups are not encrypted: the database inside, with tasks, notes and mail text, is readable. Only saved keys and tokens are sealed, and in a backup that holds `secrets-key` they open too. Store backups privately either way; with `CORTEX_SECRETS_KEY` set, they hold no key.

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

Provider keys, connection sign-ins, shell secrets, the two-factor secret and the push key are sealed with one key, in one place:

- `secrets-key` in the data volume, made at the first start. Backups and copies of the data folder hold it.
- `CORTEX_SECRETS_KEY` in `.env`, kept out of the data volume and its backups. Set it when backups leave the machine.

Never both. At each start, a set `CORTEX_SECRETS_KEY` wins: when only `secrets-key` opens the data, everything is sealed again under the variable and the file is removed. This is also how to move to the variable, or to a new one: put the key the data last ran with in `data/secrets-key`, set the new variable, start.

On a new host, restore a backup or copy the data folder, then start with the same `CORTEX_SECRETS_KEY` as before, or with none when the backup holds `secrets-key`.

When nothing it has opens the data, core does not start and says which key it needs. With the key lost for good, stop Cortex and run `docker compose run --rm --entrypoint cortex restore secrets forget`: it clears every saved key and token, turns two-factor and push off, and the next start makes a new key. Add the keys and sign-ins again in Settings; a calendar link is removed and added again.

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

## Notifications

Turned on per device in Settings, Notifications, over HTTPS or localhost. iPhone and iPad deliver them only to Cortex added to the Home Screen.

"This browser's push service is off or missing" means the browser has no push service to subscribe with:

- Brave: turn on Use Google services for push messaging in `brave://settings/privacy`, then relaunch.
- Chromium builds without Google services, such as ungoogled-chromium and plain Chromium: no push service; use Chrome, Edge, Firefox or Safari.

"The browser's push service dropped this device" after Send a test: turn notifications off and on again on that device.

## Your own browser

Tasks can use sites you are signed in to, in Chrome, Edge, Brave or another Chromium browser, version 125 or later. Open Cortex in that browser over HTTPS or on `localhost`.

1. In Settings, Connections, press Add connection, then Your browser. Name the browser and download the extension.
2. Unzip it where it can stay. In `chrome://extensions`, turn on Developer mode, press Load unpacked and choose the folder.
3. The extension asks to connect to your Cortex: press Connect. If it does not ask, open that page again and click the Cortex icon in the toolbar.

Keep Cortex open in a tab of that browser while tasks use it; a tab in the background is enough.

Then choose the browser by name in a task's message box. Cortex can use the sites you allow, in the tabs of its tab group. The first time a task needs a site, it waits until you press **Allow** in the extension. That opens by itself when Cortex is the tab in front there; otherwise click the Cortex icon. The site stays allowed until the tabs that use it have left the group. **Always** beside it keeps it allowed until you remove it. [Security](security.md#your-own-browser) says what a task can do on an allowed site.

- **Choose it for a task:** every task starts in Cortex's isolated browser. Once yours is connected, the browser menu in the message box lists it by name; the task then works only in that one. Child tasks follow, and so do schedules the task makes. A schedule's form has the same menu.
- **Share a tab:** drag it into the Cortex group, or click the Cortex icon on it and press Share this tab. Then ask a task to use the tab you added. Its site is allowed while it stays in the group.
- **See what it does:** a tab a task works in has a border, and Cortex's cursor shows where it clicks.
- **Take a tab back:** drag it out of the group. When a task is done with a tab, the tab leaves the group and stays open.
- **Allow a site ahead,** as for a schedule: open the site, click the Cortex icon, press Share this tab, then Always beside the site. Only `https` sites can be allowed.
- **Remove a site:** click the Cortex icon and press Remove, which also takes its tabs back. The connection's row in Settings lists the sites.
- **Choose per project:** "Offered in" on the connection's row.
- **Turn it off:** while a task works there, click the Cortex icon and press Stop, or press Cancel on Chrome's bar. Tasks wait until you press Turn on.
- **Offline:** a task that was using the browser waits until Cortex is open and signed in, in a tab there. One that had not started with it is told, and goes on without it.
- **Extension out of date:** download it again from the row, replace the folder's contents and press Reload in `chrome://extensions`. The connection and the sites you always allow stay.
- **Extension reinstalled:** in that browser, open the connection's row and press Connect again, then press Connect when the extension asks. Tasks and schedules stay as they are, but you allow the sites again.
- **Disconnect:** remove the row. That also forgets the browser's sites. If that Cortex is gone, remove the extension.

## Web search

Settings, Connections, Web search sets what a task's `web_search` goes through:

- **Exa**, on its free tier or with your own key.
- **An Ollama Cloud provider**, with the key it already has. Tasks on any model can use it.
- **None:** tasks have no `web_search`. Choose it to search with a connection instead, such as an MCP server.

## Shell in the box

The box holds the workspace and runs every command a task starts. To look around or fix something by hand:

```sh
docker compose exec box bash                     # a shell in /work, as root
docker compose exec -w /work/projects/<slug> box bash
```

Changes made here are not in any task's log, and the box holds no secrets: provider keys and connection tokens stay in core.

## Health and diagnostics

- `GET /api/health/live`: core answers.
- `GET /api/health/ready`: the database and the box answer (503 otherwise).
- `cortex health` is the image's health check: core answers on its admin socket, or in a box container the box daemon answers. `docker compose up -d --wait` returns only once both containers are healthy, and `docker compose ps` shows each one's health.
- `docker compose logs core` (or `box`) shows what went wrong.
- Settings, General shows versions, reachability of the box, models and the sidecar, sizes and the last backup. Copy diagnostics copies names and statuses only, never secret values; read it before sharing.

## Storage

Settings, Storage shows the workspace's size, each project's size, the use of the disk the workspace is on against a warning threshold, Trash and backups. Deleted folders stay in Trash for the days set in Settings, Limits.
