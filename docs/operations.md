# Operations

| Task | Section |
|---|---|
| Look up a config option, env var or route | [reference.md](./reference.md) |
| Log in, reset the password, turn on two-factor | [Login](#login) |
| Change a timeout or retry count | [Timeouts and retries](#timeouts-and-retries) |
| Connect GitHub | [GitHub access](#github-access-mcp) |
| Change `.env`, rebuild, update | [Apply changes](#apply-changes) |
| Back up and restore | [Back up and restore](#back-up-and-restore) |

First run is in [README.md](../README.md). How the services fit together is in [architecture.md](./architecture.md).

## Configuration

Config options and environment variables are listed, with defaults, in [reference.md](./reference.md).

`config.toml` at the repo root holds the defaults. `data/config.toml` holds runtime overrides and is merged over it one level deep, per section. Settings writes to the override file. Config changes apply immediately without a restart. Editing `.env` needs a restart ([below](#apply-changes)).

Real browser mode attaches to a Chromium-based browser on the host over its remote-debugging port. Fully quit the browser, then relaunch it with `--remote-debugging-port=9222` (macOS: `open -a "Google Chrome" --args --remote-debugging-port=9222`; Linux: `google-chrome --remote-debugging-port=9222`; Windows: append the flag to the shortcut's Target). Firefox and Safari are not supported. Then turn on "real browser" in the chat's Automation controls.

Some sections have no shipped default and appear only in `data/config.toml`: `[identity]`, `[real_browser].cdp_host` and `[mcp_servers.*]`.

The LLM API key is not configured here. Add it on the Vault page as `LLM_API_KEY`, or under the secret name a provider names in `api_key_secret`.

## Login

- The first boot generates a random password, printed by `docker compose logs app` and shown on the login page until the first login. Change it in Settings → Password.
- `CORTEX_PASSWORD_OVERRIDE` forces a password on every startup and overwrites Settings changes. Use it for scripted deploys only.
- To set a password once, add `"password": "..."` to `data/auth.json` and restart. The next boot hashes it and deletes the plain text.
- Two-factor is off until enabled in Settings. Once on, each login needs an authenticator code or a one-time recovery code (shown once at setup). "Remember this browser" skips the code on that browser for 30 days.
- Sessions are opaque tokens stored as hashes in SQLite. Logging out deletes the row and revokes the session at once. `[auth].session_ttl_minutes` sets the lifetime of new logins and their cookie, 30 days by default.
- Set `CORTEX_COOKIE_SECURE=1` once `app` is served over HTTPS. It is off by default so plain-HTTP LAN access works.
- Set `CORTEX_TRUST_PROXY=1` only behind a reverse proxy that sets `X-Forwarded-For`. `Dockerfile.app` sets it, since `web` always sits in front. Without a trusted proxy, a client could spoof the header and avoid the login rate limit.

## Vault password

The vault password derives the encryption key, so it cannot be rotated once secrets exist. Changing it orphans every stored secret.

If `CORTEX_VAULT_PASSWORD` is unset, `app` generates one into `data/.secrets.json`. Setting an explicit value after the vault already holds secrets under the generated one counts as changing it.

`EXEC_TOKEN` is generated the same way. It is the bearer token between `app` and each sandbox container.

## Timeouts and retries

- `[model].timeout_s` is an idle timeout. A model call fails when the provider sends no data for that long. A call that keeps streaming is never cut off, however long it runs.
- `[classifier].timeout_s` bounds the whole call to the classifier model, which also writes session titles and judges auto-continue. A classifier failure denies the egress call it was checking. A model that has to load first needs a longer timeout than a hosted one. Set `provider` or `name` to `""` to use `[model]` for these calls.
- A model call that fails with a transient error, including a dropped connection, is retried up to 6 times. A throwing tool call is retried up to 3 times. A cut-off, invalid or empty turn is retried up to 2 times. A run that makes 100 tool-using turns without a new message or approval from you stops with an error. These limits are fixed in code.
- A scheduled job whose run fails with a retryable error, such as a stalled stream or a network failure after the model retries ran out, is retried 5, 15, then 30 minutes later, and again every 30 minutes while it keeps failing. A task that fails 10 runs in a row is deactivated.
- A scheduler or heartbeat tick that arrives long after it was due, as when the machine slept, reconciles runs left in `RUNNING`.
- Finished sessions older than `[sessions].retention_days` are deleted when `app` boots. A long-running instance does not prune until its next restart.

The mechanism is in [architecture.md](./architecture.md).

## Settings pages

| Section | What it controls |
|---|---|
| Providers | Model endpoints and which vault secret holds each key |
| Default model | The provider and model every new session starts with. A session can override it, and a scheduled job can pin its own. |
| Classifier | The small model for egress checks, auto-continue and titles |
| Compaction, Auto-continue | What happens when history fills the context window, and whether an unfinished-looking stop continues |
| Runtime | Session length, retention, model timeout, retry counts and the scheduler interval |
| Identity | The user's name and timezone, shown to the agent. Unset omits it from the prompt. |
| Memory | A list of short entries, each with an id (`memory.json`), all shown to the agent every turn. It changes them with `update_memory` (add, edit or remove an entry), up to 3,000 characters of entries. The Settings page edits entries without that limit |
| System prompt | Read-only view of what each run sends as the system message, with a token estimate |
| Sandbox | The hosts a session's shell may reach, and recently denied destinations |
| Password, Two-factor authentication | Login |

Other pages:

- **Vault**: stored secrets. Only key names are shown. Each key lists which skills read it and when.
- **Vault → Exec env vars**: forwarded into every `workspace_exec` and `spawn_process` shell, readable by that shell. Use only low-value credentials.
- **Skills**: review, approve and reject proposals. Deactivate, edit, reactivate and delete approved ones.
- **Schedule**: review, approve and reject proposed cron jobs. Deactivate, delete and run approved ones on demand.
- **MCP**: remote tool servers and their OAuth or header credentials.

## GitHub access (MCP)

GitHub is a built-in server on the MCP page. Choose "connect via device code", enter the code at github.com, and the token is stored in the vault under `mcp_oauth_state:github`. The server URL ends in `/readonly`, which limits it to read tools.

The device flow uses the public client id in `[github].oauth_client_id`, or `CORTEX_GITHUB_OAUTH_CLIENT_ID`. It points at a GitHub App, and GitHub Apps ignore the OAuth scope. Access is whatever the App's repository permissions grant on github.com (Developer settings → GitHub Apps → Permissions & events). If the consent screen lists write access, set those permissions to read-only there, then reconnect.

## Apply changes

| Change | Command |
|---|---|
| `.env` value (except `EXEC_TOKEN`) | `docker compose restart app` |
| `EXEC_TOKEN` | `docker compose up -d --force-recreate app` |
| Code change | `docker compose build && docker compose up -d` |
| New base images | `docker compose pull && docker compose build && docker compose up -d` |
| Rebuild without layer cache | `docker compose build --no-cache && docker compose up -d` |

`EXEC_TOKEN` is substituted into `docker-compose.yml` when the container is created, so it needs a recreate. `app` forwards it into each new sandbox container.

`app` and `web` rebuild independently. Sandbox containers use the image from `Dockerfile.exec`. `app` builds it on first use, or run `docker compose --profile image-only build exec` to build it ahead.

## Back up and restore

State is in `./data` (a bind mount) and the `cortex_ts_workspace` Docker volume. The volume holds one workspace folder per chat (`sessions/<id>`), one per scheduled job (`sessions/job-<id>`), and the `shared` folder every chat sees. It is mounted at `data/workspace` inside `app`. A workspace from before this layout is moved into `shared` on first boot.

| Path in `data/` | Contents |
|---|---|
| `auth.json` | Password hash, TOTP secret, recovery code hashes |
| `cortex.db` | Sessions, events, jobs, skill metadata, login sessions |
| `config.toml` | Runtime config overrides |
| `memory.json` | Memory entries. A `memory.md` from an earlier version is converted to one entry per line on first read and kept as `memory.md.migrated` |
| `vault.json.enc` | Encrypted secrets |
| `.secrets.json` | Generated vault password and `EXEC_TOKEN`. Losing it while `vault.json.enc` survives orphans every secret. |
| `skills/`, `skills-proposed/` | Approved and pending skill source |
| `session-data/` | Per-session uploads and agent-written files |

Back up with `app` stopped so the database is not mid-write:

```bash
docker compose stop
tar czf cortex-backup.tar.gz data/
mkdir -p cortex-backup
docker run --rm -v cortex_ts_workspace:/data -v $(pwd)/cortex-backup:/backup \
  alpine tar czf /backup/ts_workspace.tar.gz -C /data .
docker compose up -d
```

Restore:

```bash
docker compose stop
rm -rf data && tar xzf cortex-backup.tar.gz
docker run --rm -v cortex_ts_workspace:/data -v $(pwd)/cortex-backup:/backup \
  alpine sh -c 'rm -rf /data/* && tar xzf /backup/ts_workspace.tar.gz -C /data'
docker compose up -d
```

The vault password must match the one used when the backup was made. When it is generated, it travels inside `data/.secrets.json`. When it is set in `.env`, keep that value with the backup.
