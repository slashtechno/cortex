# Operations

Configuration, updating, and backup/restore. See [README.md](./README.md) for first run and [ARCHITECTURE.md](./ARCHITECTURE.md) for how the three containers fit together.

## Environment variables (`.env`)

| Variable | Required | Description |
|---|---|---|
| `CORTEX_VAULT_PASSWORD` | Yes | Encrypts the vault. Can't be rotated once secrets exist — see below. |
| `CORTEX_PASSWORD_OVERRIDE` | No | Advanced only — see below. |
| `CORTEX_JWT_SECRET_OVERRIDE` | No | Advanced only — see below. |
| `CORTEX_DATA_DIR` | No | Data path inside `cortex`/`kernel` (default `/app/data`). Must match the volume mount |

Everything else (Ollama token, model, thinking effort, session retention) is set from the web UI after first boot.

**Admin password**: random on first boot (see `docker compose logs cortex`), changeable anytime via **Settings → Password** — that's the normal path. Two advanced escape hatches:
- `CORTEX_PASSWORD_OVERRIDE` forces this password on *every* startup, silently undoing UI changes each restart. For scripted deploys, not everyday use.
- Or add `"password": "..."` to `data/auth.json` and restart — one-time, hashed and deleted on that boot, doesn't keep re-applying.

**Two-factor auth**: off by default; turn on via **Settings → Two-factor authentication**. Once enabled, every login needs an authenticator code (or a one-time recovery code, shown once at setup) in addition to the password — no exceptions for LAN/local access. Check "remember this browser" at the prompt to skip it on that browser for 30 days.

Don't want a phone app for this? `cortex-totp` (installed alongside the `cortex` command) prints the live code for this instance, refreshing with a countdown until Ctrl+C — `docker compose exec cortex cortex-totp`. It reads `auth.json` directly, which is no new exposure: anyone who can read that file already has the password hash and JWT secret too.

**Session signing secret**: generated once and persisted to `data/auth.json` (`jwt_secret`) — normal restarts reuse it, so logins survive a restart/redeploy. `CORTEX_JWT_SECRET_OVERRIDE` forces a specific one on *every* startup instead (same semantics as `CORTEX_PASSWORD_OVERRIDE` above) — only for scripted deploys that need to inject or rotate it explicitly; rotating it invalidates every existing session.

**Vault password**: no UI equivalent, and can't be rotated once secrets exist — it derives the vault's encryption key, so changing it orphans every stored secret (re-add them after).

## Global settings (web UI)

- **Settings → Model**: default Ollama Cloud model, output token tier, thinking effort (off/low/medium/high/max)
- **Settings → Vault**: stored secrets (`OLLAMA_TOKEN` and anything a skill later requests)
- **Settings → Password**: change admin password

## `config.toml` (advanced)

Lives in the `cortex_data` volume at `config.toml`, seeded from the image's defaults. The Settings UI writes to it, or edit it directly:

```toml
[model]
provider = "ollama-cloud"
name = "deepseek-v4-flash"
thinking = "high"

[heartbeat]
enabled = false
interval_minutes = 30

[sessions]
retention_days = 30   # auto-prune sessions older than this
```

## Apply an `.env` change

Same rule as below applies here, and it's easy to miss since no code changed: editing `.env`
(e.g. `CORTEX_PASSWORD_OVERRIDE`) only takes effect once the container is *recreated*, not just
restarted — `docker compose restart` reuses the container as-is and won't pick up the new value.
Recreating `cortex` alone to pick up the change breaks the kernel admin-token handshake the same
way a code-change rebuild does (see below) — recreate both together:

```bash
docker compose up -d --force-recreate cortex kernel
```

## Rebuild after a code change

All three services share one image, so a rebuild affects all of them:

```bash
docker compose build && docker compose up -d --force-recreate cortex kernel sandbox
```

`cortex` and `kernel` must always be recreated **together**, not restarted individually — `kernel` accepts `cortex`'s admin-token registration exactly once per process lifetime, so recreating only `cortex` leaves `kernel` holding a stale token and every admin call (vault, skill approval) starts 403ing. `docker compose restart` is fine (nothing gets recreated); `docker compose up -d --force-recreate cortex` alone is not.

## Update

```bash
docker compose pull          # new base images, if any
docker compose build         # recompile + repackage all three services
docker compose up -d --force-recreate cortex kernel sandbox
```

For fully isolated rebuilds (no Docker layer cache):

```bash
docker compose build --no-cache && docker compose up -d --force-recreate cortex kernel sandbox
```

## Back up

Everything persistent lives in two Docker volumes (or your custom `CORTEX_DATA_DIR`):

```
cortex_data/                 # volume: cortex_data
├── auth.json                # admin credentials
├── config.toml               # global settings
├── mode.json                 # per-session tier
├── memory/
│   ├── sessions/              # conversation history
│   └── facts.json             # durable facts (remember tool)
├── skills/
│   ├── config/                 # skill config values
│   ├── pending/                 # awaiting review
│   └── rejected/                 # rejected proposals
├── vault.json.enc             # encrypted secrets
├── vault_requests.json         # pending secret requests
├── approvals.json               # per-session ask-once capability approvals
├── schedule.json                 # scheduled jobs
└── tasks_ledger.json              # autonomous-run history

cortex_skills_active/          # volume: cortex_skills_active (SEPARATE from
                                 # cortex_data — active/, mounted read-write
                                 # only in kernel, read-only in cortex)
```

`skills/active/` is its own volume, not a subdirectory of `cortex_data` on disk (it's mounted over that path in both containers) — a full backup needs **both** volumes, not just one.

**Back up both volumes:**

```bash
docker run --rm \
  -v cortex_cortex_data:/data \
  -v $(pwd)/cortex_backup:/backup \
  alpine tar czf /backup/cortex_data.tar.gz -C /data .

docker run --rm \
  -v cortex_cortex_skills_active:/data \
  -v $(pwd)/cortex_backup:/backup \
  alpine tar czf /backup/cortex_skills_active.tar.gz -C /data .
```

(Volume names are prefixed with your Compose project name — `cortex_` above assumes a project directory named `cortex`; run `docker volume ls` to confirm yours.)

**Or back up just the key files** (this walks through `cortex`'s own mounts, which include both volumes at their normal paths, so one command covers both):

```bash
docker exec cortex tar czf - -C /app/data \
  auth.json config.toml mode.json vault.json.enc \
  memory/facts.json skills/active skills/config \
  | tar xzf - -C ./cortex_backup
```

## Restore

Stop Cortex, clear or rename the old volumes, then restore:

```bash
docker compose stop cortex kernel sandbox

# Option A: full volume restore (both volumes)
docker run --rm -v cortex_cortex_data:/data -v $(pwd)/cortex_backup:/backup \
  sh -c 'rm -rf /data/* && tar xzf /backup/cortex_data.tar.gz -C /data'
docker run --rm -v cortex_cortex_skills_active:/data -v $(pwd)/cortex_backup:/backup \
  sh -c 'rm -rf /data/* && tar xzf /backup/cortex_skills_active.tar.gz -C /data'

# Option B: restore individual files
docker cp ./cortex_backup/vault.json.enc cortex:/app/data/
docker cp ./cortex_backup/auth.json cortex:/app/data/

docker compose up -d cortex kernel sandbox
```

The vault password (`CORTEX_VAULT_PASSWORD` in `.env`) must match the one used when the backup was made, or vault data will be unreadable.
