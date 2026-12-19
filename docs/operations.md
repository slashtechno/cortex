# Operations

Commands run in the folder with `compose.yml`.

## Where things live

| Volume | Holds |
|---|---|
| `data` | `cortex.db` (every row and the event log), `vault-password` when `CORTEX_VAULT_PASSWORD` is unset, `initial-password` until the first sign-in, `backups/` |
| `work` | The workspace: project and task folders, job logs, Trash |
| `skills` | Skill folders; core writes them (Settings, Skills, including a suggested skill kept there), the box reads them at `/work/skills` |
| `boxkey` | The token core and the box share |
| `tsstate`, `tssocket`, `tsserve` | The Tailscale sidecar's state, socket and serve config |

Volume names carry the Compose project name, by default the folder's name: `cortex_data` and so on.

To keep `data`, `work` or `skills` in a folder on the host instead, such as on a data drive that is backed up, set `CORTEX_DATA_DIR`, `CORTEX_WORK_DIR` or `CORTEX_SKILLS_DIR` in `.env`. The containers run as root, so any folder works. To move a running install:

1. In Settings, Storage, choose Back up now, then copy it out: `docker compose cp core:/data/backups ./cortex-backups`.
2. `docker compose down`, set the folders in `.env`.
3. `docker compose run --rm -v "$PWD/cortex-backups/<file>.tar:/in.tar:ro" restore /in.tar`, then `docker compose up -d --wait`.

A host backup that copies the data folder while Cortex runs may catch `cortex.db` mid-write; the nightly backups in `backups/` are consistent, so exclude `cortex.db*` and keep `backups/`.

## Backups

Settings, Storage, Back up now writes one file; a nightly backup is made once a day, counted from the last one, and the newest nightly backups are kept (`backupsKept` in Settings, Limits; 7 recommended). Manual backups stay until deleted. Each is one tar in `backups/` in the data volume:

- `cortex.db`, copied with `VACUUM INTO`;
- `vault-password`, when the vault key is in the data volume;
- `skills.tar` and `workspace.tar.gz`;
- `manifest.json` with the version and time.

Without `CORTEX_VAULT_PASSWORD`, a backup holds the vault key next to the sealed secrets, so anyone with the file can read every secret. With it set, the key stays out of backups and a restore needs that password. Store backups privately either way.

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

The restore backs up what is there first (`pre-restore`), refuses a backup from a newer version, and refuses while core is running. A backup made outside the volume goes in first with `docker compose run --rm -v "$PWD/file.tar:/in.tar:ro" restore /in.tar`. If the backup has no vault key file, start Cortex with the `CORTEX_VAULT_PASSWORD` it was made with.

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
