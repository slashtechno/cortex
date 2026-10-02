# Operations

Configuration, updating, and backup/restore for the TypeScript/Bun stack. See [README.md](./README.md) for first run and [ARCHITECTURE.md](./ARCHITECTURE.md) for how the three services fit together.

## Environment variables (`.env`)

| Variable | Required | Description |
|---|---|---|
| `CORTEX_VAULT_PASSWORD` | No | Encrypts the vault. Auto-generated into `data/.secrets.json` on first boot if unset. Can't be rotated once secrets exist — see below. |
| `EXEC_TOKEN` | No | Shared bearer token between `app` and each per-session sandbox container it spawns (`sandbox/manager.ts`) — a sandbox refuses to start without it. Auto-generated into `data/.secrets.json` on first boot if unset, same as `CORTEX_VAULT_PASSWORD`. Set explicitly with `openssl rand -hex 32`. |
| `CORTEX_PASSWORD_OVERRIDE` | No | Forces the login password on every startup — see below. |
| `CORTEX_COOKIE_SECURE` | No | Set to `1` once served over HTTPS — see below. |
| `CORTEX_TRUST_PROXY` | No | Set to `1` only when a trusted reverse proxy sits in front of `app` and sets `X-Forwarded-For` itself (`Dockerfile.app` sets this to `1` by default, since the shipped topology always puts `web`'s Caddy in front of `app`). Without it, login rate limiting uses the real TCP connection instead of a header a client could otherwise spoof to dodge the limit entirely. |

Everything else (LLM API key, model, scheduler jobs) is set from the web UI after first boot.

**Login password**: random on first boot (`docker compose logs app`), changeable anytime from Settings — that's the normal path. `CORTEX_PASSWORD_OVERRIDE` forces this password on *every* startup instead, silently undoing UI changes each restart — for scripted deploys, not everyday use. A one-time alternative: add `"password": "..."` directly to `data/auth.json` and restart — hashed and deleted on that boot, doesn't keep re-applying.

**Two-factor auth**: off by default; enable from Settings. Once enabled, every login needs an authenticator code (or a one-time recovery code, shown once at setup) in addition to the password. Check "remember this browser" at the prompt to skip it on that browser for 30 days.

**Sessions**: opaque tokens stored (as a hash) in SQLite, not JWT — there's no signing secret to manage or rotate. Logging out, or deleting the corresponding row, revokes a session immediately; there's no "wait for it to expire" gap the way the old JWT design had.

**Cookies over HTTPS**: set `CORTEX_COOKIE_SECURE=1` once `app` is actually served over HTTPS (behind a reverse proxy, most likely) — the default is off specifically so plain-HTTP localhost/LAN access still works.

**Vault password**: no UI equivalent, and can't be rotated once secrets exist — it derives the vault's encryption key, so changing it orphans every stored secret (re-add them after). Auto-generated into `data/.secrets.json` if `CORTEX_VAULT_PASSWORD` is left unset in `.env` — the same rotation caveat applies: setting (or changing) an explicit `.env` value after the vault already holds secrets under the generated one is exactly the "changing it" case above, not a safe override.

## Settings (web UI)

- **Settings → providers**: available model providers
- **Settings → default model**: the provider/model every new session (chat, scheduled, heartbeat) starts with, unless overridden per-session or, for a scheduled task, pinned on that task (Schedule page, per-job "Model" section)
- **Settings → classifier**: the provider/model used for small, cheap background calls — the tier-3 egress risk classifier (see README.md's trust model table) and session title generation — independent of the default model, shares the same provider list
- **Settings → runtime**: session length, how long finished sessions are kept before the retention sweep drops them, model-call timeout, tool/model retry counts, and the scheduler/heartbeat interval — all take effect immediately, no restart needed
- **Settings → identity**: the user's name and timezone, shown to the agent in its system prompt — unset means that part of the prompt is omitted, not a placeholder
- **Settings → memory**: a markdown file the agent can read and update across conversations (`update_memory` tool), shown to it in full on every turn; edit and save it here directly
- **Settings → system prompt**: read-only view of exactly what every run sends the model as its system message (identity, the user, trust tiers, Memory's content, connected services), with a token-cost estimate next to it
- **Settings → sandbox**: the egress allowlist every session's sandboxed shell may reach over the network (add/remove hosts, takes effect on the next request, no restart), plus a log of recently denied destinations
- **Vault**: stored secrets (each provider's own API key — `LLM_API_KEY` by default for Ollama Cloud, see Settings → Providers for others — plus anything a skill later requests) — key names only are ever shown; values never round-trip back to the browser. Each key also shows a "used by" list of which skills have read it and when.
- **Vault → Exec env vars**: separate from the above — forwarded into every `workspace_exec`/`spawn_process` shell call, so use only for low-value credentials (e.g. a scopeless GitHub PAT for rate-limit relief)
- **Skills**: review/approve/reject proposed skills; deactivate/reactivate, edit, or permanently delete approved ones (edit and delete require deactivating first)
- **Schedule**: cron jobs; review/approve/reject agent-proposed ones, deactivate/reactivate or permanently delete approved ones, run any approved one on demand

## GitHub access (MCP)

GitHub ships built-in on the MCP page (`app/src/mcp/registry.ts`'s `BUILTIN_SERVERS`) — no server to add, just click "connect via device code." That drives GitHub's OAuth device flow (`app/src/mcp/githubDeviceAuth.ts`): you get a short code, enter it at github.com, done. The URL is `https://api.githubcopilot.com/mcp/readonly` (the `/readonly` suffix restricts every exposed tool to read access, no PR/issue write tools reachable regardless of token scope). The resulting token is stored the same way any other MCP server's OAuth state is (Vault, `mcp_oauth_state:` prefix), never in Exec env vars.

Device flow uses a shared, public `client_id` (`[github].oauth_client_id` in `config.toml`, overridable via `CORTEX_GITHUB_OAUTH_CLIENT_ID`) pointing at a GitHub App — **read access isn't guaranteed by the MCP URL alone**. GitHub Apps ignore the OAuth `scope` parameter entirely; actual access is whatever the App's own **Repository permissions** are set to on github.com (Developer settings → GitHub Apps → Permissions & events). If the consent screen you see lists write access (code, issues, PRs, webhooks, deploy keys, ...), that App's permissions need to be set to Read-only there — this repo's code can't narrow it for you. Existing connections need to reconnect (device flow again) after a permissions change.

## `config.toml` (advanced)

Lives at the repo root, seeded as a default; `data/config.toml` holds runtime overrides, shallow-merged per top-level section on top of it:

```toml
[model]
provider = "ollama-cloud"

[classifier]
provider = "ollama-cloud"  # references a [providers.<id>] table, like [model]'s provider does
name = "..."

[auth]
session_ttl_minutes = 43200
```

## Resilience to network blips (running on a laptop)

`[agent].max_model_retries` in `config.toml` (default 6) controls how long a run's model call retries through a network blip before giving up — see ARCHITECTURE.md's "Resilience to network blips" for the full mechanism (this plus the scheduler's own same-day retry for recurring jobs). That only covers a call that fails outright; a connection that's open but never sends a response isn't a failure to retry, it's a hang — `[model].timeout_s` (default 120) bounds a single model call against exactly that case, same purpose `[classifier].timeout_s` already serves for the classifier/title-generation model.

## Apply an `.env` change

`.env` is bind-mounted into `app` and re-read at process startup, so most changes (e.g. `CORTEX_PASSWORD_OVERRIDE`) take effect on a plain restart:

```bash
docker compose restart app
```

`EXEC_TOKEN` is the exception — it's substituted into `docker-compose.yml`'s `environment:` block at container-*creation* time, not read from the mounted file, so changing it needs a recreate. There's no standalone `exec` container to recreate alongside it (see docker-compose.yml's `exec:` service comment) — `app` is the only container that reads `EXEC_TOKEN` directly, and it forwards the current value into each new per-session sandbox container it spawns:

```bash
docker compose up -d --force-recreate app
```

## Rebuild after a code change

`app`, `exec`, and `web` each have their own Dockerfile (`Dockerfile.app`, `Dockerfile.exec`, `Dockerfile.web`) and can be rebuilt independently — there's no shared-image, must-recreate-together constraint the way the old three-container split had (no admin-token handshake between them to go stale):

```bash
docker compose build && docker compose up -d
```

## Update

```bash
docker compose pull    # new base images, if any
docker compose build
docker compose up -d
```

For fully isolated rebuilds (no Docker layer cache):

```bash
docker compose build --no-cache
docker compose up -d
```

## Back up

Everything persistent lives in `./data` (bind-mounted, not a named volume — see `docker-compose.yml`) plus the `ts_workspace` named volume `exec` uses for its working files:

```
data/
├── auth.json           # login password hash, TOTP secret, recovery code hashes
├── cortex.db            # SQLite — sessions, events, jobs, skills metadata, auth_sessions
├── config.toml           # runtime config overrides
├── vault.json.enc         # encrypted secrets
├── .secrets.json           # auto-generated CORTEX_VAULT_PASSWORD/EXEC_TOKEN if not set in .env — losing
│                            # this while vault.json.enc survives permanently orphans every stored secret
├── skills/                 # approved skill source
├── skills-proposed/         # pending review
└── session-data/             # per-session files (uploads + agent-written), app-only
```

```bash
tar czf cortex-ts-backup.tar.gz data/

docker run --rm \
  -v cortex-ts_ts_workspace:/data \
  -v $(pwd)/cortex-ts-backup:/backup \
  alpine tar czf /backup/ts_workspace.tar.gz -C /data .
```

(Volume name is prefixed with the Compose project name — `cortex-ts` per `docker-compose.yml`'s `name:`; run `docker volume ls` to confirm.)

## Restore

```bash
docker compose stop

rm -rf data && tar xzf cortex-ts-backup.tar.gz

docker run --rm -v cortex-ts_ts_workspace:/data -v $(pwd)/cortex-ts-backup:/backup \
  sh -c 'rm -rf /data/* && tar xzf /backup/ts_workspace.tar.gz -C /data'

docker compose up -d
```

The vault password must match the one used when the backup was made, or vault data will be unreadable. If it's set explicitly, that's `CORTEX_VAULT_PASSWORD` in `.env`; the default (no `.env` value) is auto-generated into `data/.secrets.json`, restored automatically as part of the `data/` tree above — nothing to match by hand in that case, as long as the whole `data/` directory was backed up together.
