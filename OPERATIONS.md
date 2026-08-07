# Operations

Configuration, updating, and backup/restore. See [README.md](./README.md) for first run and [ARCHITECTURE.md](./ARCHITECTURE.md) for how the three containers fit together.

## Environment variables (`.env`)

| Variable | Required | Description |
|---|---|---|
| `CORTEX_VAULT_PASSWORD` | Yes | Password for encrypting stored secrets (vault). Held only by `kernel`. Can't be changed after secrets exist without losing them — see below. |
| `CORTEX_PASSWORD_OVERRIDE` | No | Forces the admin password on every startup, overriding whatever's stored (including a password set via the UI). Leave unset — see below. |
| `CORTEX_DATA_DIR` | No | Where data lives inside `cortex`/`kernel` (default `/app/data`). Must match the Docker volume mount |

Everything else — the Ollama Cloud token, model choice, thinking effort, session retention — is set from the web UI (Settings) after first boot, not from `.env`.

**Admin password**: if unset, a random one is generated on first boot (printed to `docker compose logs cortex`) and persisted to `data/auth.json`; change it anytime from **Settings → Password**, which also persists there and survives restarts. `CORTEX_PASSWORD_OVERRIDE` is only for forcing a *specific* password back in on every single startup (scripted provisioning, or you're locked out) — setting it means any password change made from the UI gets silently overwritten back to the override value on the next restart.

**Vault password**: unlike the admin password, `CORTEX_VAULT_PASSWORD` has no UI equivalent and can't safely be rotated once secrets exist — it derives the AES key that decrypts `vault.json.enc`, so changing it makes every existing vault entry permanently undecryptable. If you need to rotate it, re-add each vault secret from scratch afterward.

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
