# Operations

| Task | Section |
|---|---|
| Look up a config option, env var or route | [reference.md](./reference.md) |
| Log in, reset the password, turn on two-factor | [Login](#login) |
| Use Ollama and set up the decision model | [Ollama](#ollama-and-the-decision-model) |
| Change a timeout or retry count | [Timeouts and retries](#timeouts-and-retries) |
| Connect GitHub | [GitHub access](#github-access-mcp) |
| Get notifications on a phone | [Push notifications](#push-notifications) |
| Publish the agent's apps on your tailnet, or open the UI over HTTPS | [Apps and Tailscale](#apps-and-tailscale) |
| Change `.env`, rebuild, update | [Apply changes](#apply-changes) |
| Try a new version beside the live one | [Side-by-side trial](#side-by-side-trial) |
| Back up and restore | [Back up and restore](#back-up-and-restore) |
| Upgrade from the previous design | [Upgrading from the previous design](#upgrading-from-the-previous-design) |

First run is in [README.md](../README.md). How the services fit together is in [architecture.md](./architecture.md).

## Configuration

Config options and environment variables are listed, with defaults, in [reference.md](./reference.md).

`config.toml` at the repo root holds the defaults. `data/config.toml` holds runtime overrides and is merged over it one level deep, per section. Settings writes to the override file. Config changes apply immediately without a restart. Editing `.env` needs a restart ([below](#apply-changes)).

Real browser mode attaches to a Chromium-based browser on the host over its remote-debugging port, using a profile of its own. Start it with `--remote-debugging-port=9222 --user-data-dir="$HOME/.cortex-browser"` (macOS: `open -na "Google Chrome" --args …`; Linux: `google-chrome …`; Windows: `chrome.exe …`) and sign in to your sites in that window once. Firefox and Safari are not supported. Then turn on "Use my browser" in the chat's options; its help dialog shows the exact command and whether the port answers. Calls through the real browser ask like a connection write.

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

## Vault password and the box token

The vault password derives the encryption key, so it cannot be rotated once secrets exist. Changing it orphans every stored secret.

If `CORTEX_VAULT_PASSWORD` is unset, `app` generates one into `data/.secrets.json`. Setting an explicit value after the vault already holds secrets under the generated one counts as changing it.

`EXEC_TOKEN` is generated the same way. It is the bearer token between `app` and the box. `app` also writes it to `data/box/token` on every boot; the box container mounts that folder read-only (`EXEC_TOKEN_FILE=/run/box/token`) and waits for the file, so the two always agree and no `.env` entry is needed.

## Ollama and the decision model

Local chat models: add a provider in Settings with kind `ollama-native` and the base URL ending in `/api` (for example `http://host.docker.internal:11434/api`). Cortex talks to Ollama's OpenAI-compatible `/v1` path, which ignores per-request `num_ctx`. Set the context length on the server instead, for example `OLLAMA_CONTEXT_LENGTH=32768`, and `context_length` on the provider so Cortex knows the window.

Auto mode needs a decision model (a System One model such as `tev1`; a chat model is rejected and every call asks) on an Ollama server (version 0.35 or later):

```bash
ollama pull tev1          # about 4.5 GB; reads about 2k tokens
```

`[review].url` and `[review].model` select it (also Settings → Models → Approvals). Under compose, `app` reaches the host's Ollama at `http://host.docker.internal:11434` unless `CORTEX_REVIEW_URL` says otherwise; `docker compose --profile ollama up` starts an `ollama` service at `http://ollama:11434`. `laya` (512-token window) needs Ollama 0.40 or later and a smaller `[review].max_chars`. With no reachable decision model, auto mode asks for every call.

### Local model measurements

One benchmark, October 2026, on an M4 Mac with 16 GB and Ollama 0.35. It used an earlier prompt and tool set, so treat the numbers as relative. Measure before relying on a model not listed.

- `qwen3.5:4b` was the best all-rounder (26/30 tool tasks, 23–27 tok/s). `gemma4:e2b`, `lfm2.5` and `ministral-3:8b` were within noise on tool use; ministral was 3–4× slower. Thinking cost 3–9× the time for no gain.
- Small models are unreliable at saving state: gemma and ministral reported saves they never made, qwen and lfm overwrote whole files. Check the file.
- Tool schemas dominated the prompt (about 65% at 41 tools). Ollama reuses the cached prefix, so a repeat takes under 1 s, but a change near the start of the prompt or tool list re-reads everything (10–30 s). Keep the prefix stable.
- A `num_ctx` smaller than the prompt truncates silently with `done_reason: "stop"`; keep `OLLAMA_CONTEXT_LENGTH` at 32768.

## Timeouts and retries

- `[model].timeout_s` is an idle timeout. A model call fails when the provider sends no data for that long. A call that keeps streaming is never cut off.
- `[agent].max_model_retries` (default 3) is how many times a failed model request is retried before the run fails.
- `[review].timeout_s` bounds a decision-model call. A failure asks the user.
- A scheduled job whose run fails with a retryable error is retried 5, 15, then 30 minutes later, and again every 30 minutes while it keeps failing. A task that fails 10 runs in a row is deactivated and you are notified.
- A run left unfinished by a restart, a crash or a sleeping machine continues on its own when `app` starts again.

## Settings pages

| Section | What it controls |
|---|---|
| Models | Providers, the default model and reasoning effort, the default approval mode and the decision model |
| Agent | Identity, compaction, notifications and the read-only system prompt |
| Memory and skills | The files in `/workspace/memory` and `/workspace/skills`, and a read-only list of skills |
| Security | Password and two-factor authentication |

Other pages:

- **Vault**: stored secrets. Only key names are shown. Each key has a switch for whether commands may ask for it by name (off by default), its last use, and the chats that used it.
- **Connections**: remote tool servers (MCP), their OAuth or header credentials, and the auto, ask or deny setting of each tool.
- **Inbox**: chats waiting for approval or stopped with an error, proposed tasks and apps, chats working now, and chats that finished since this browser last left the page.
- **Schedule**: review, approve and reject proposed cron jobs; set a job's mode and project; deactivate, delete and run approved ones.
- **Apps**: review, approve and reject apps the agent proposes; start, stop, restart, read the log of and delete approved ones.

## GitHub access (MCP)

GitHub is a built-in server on the Connections page. Choose "connect via device code", enter the code at github.com, and the token is stored in the vault under `mcp_oauth_state:github`. The server URL ends in `/readonly`, which limits it to read tools.

The device flow uses the public client id in `[github].oauth_client_id`, or `CORTEX_GITHUB_OAUTH_CLIENT_ID`. It points at a GitHub App, and GitHub Apps ignore the OAuth scope. Access is whatever the App's repository permissions grant on github.com (Developer settings → GitHub Apps → Permissions & events). If the consent screen lists write access, set those permissions to read-only there, then reconnect.

For `git` and `gh` inside the box, store a narrow token in the Vault as `GITHUB_TOKEN`, switch on "Commands can use this", and the agent names it in `bash` (`secrets: ["GITHUB_TOKEN"]`).

## Push notifications

Settings → Agent → Push notifications turns on notices for the current browser: a chat waiting for approval or blocked, and a failed scheduled task. Browsers need HTTPS or `localhost` to subscribe, so on a phone put the UI behind any HTTPS front (for example `tailscale serve`), and on iOS add it to the Home Screen first. Keys live in `data/vapid.json`; deleting it makes every browser turn push on again. The `[notifications]` URL keeps working beside push.

## Apps and Tailscale

With `TS_AUTHKEY` set, the stack adds one node, `cortex-apps`, to your tailnet. It publishes the apps you approve at `https://cortex-apps.<tailnet>.ts.net:<port>`, to your tailnet devices only. The box is never on the tailnet, and the host's own Tailscale is not touched.

1. In the Tailscale admin console, turn on MagicDNS and HTTPS certificates (DNS page).
2. Create a non-ephemeral auth key and put it in `.env` as `TS_AUTHKEY` (compose reads it; the node keeps its login in a volume).
3. `docker compose up -d`.
4. On the `cortex-apps` machine page, disable key expiry.

The Apps page reads the node's name from the sidecar; `[apps].host` overrides it.

Ports 1024–65535 are available except 8104. Apps have no login of their own; the agent is told to password-protect anything private. To limit who reaches them, name the node under `hosts` in your policy file (its 100.x address) and grant only your devices:

```json
"hosts": { "cortex-apps": "100.x.y.z" },
"grants": [{ "src": ["autogroup:member"], "dst": ["cortex-apps"], "ip": ["443", "1024-65535"] }]
```

Cortex rejects write requests sent by pages on other hostnames, so serve the UI from a different hostname than `cortex-apps`.

## Apply changes

| Change | Command |
|---|---|
| `.env` value | `docker compose restart app` |
| Code change | `docker compose build && docker compose up -d` |
| New base images | `docker compose pull && docker compose build && docker compose up -d` |
| Rebuild without layer cache | `docker compose build --no-cache && docker compose up -d` |

`app`, `box` and `web` rebuild independently. The box keeps the workspace volume across rebuilds; its running shell commands end when it restarts.

## Side-by-side trial

A second copy runs beside the live one with its own project name, data folder, workspace volume and port. Copy `data/` and, for realism, the workspace volume, then start it:

```bash
export COMPOSE_PROJECT_NAME=cortex-next WORKSPACE_VOLUME=cortex_next_workspace DATA_DIR=./data-next WEB_PORT=8792
mkdir data-next && cp data/{cortex.db,vault.json.enc,config.toml,auth.json,memory.json} data/.secrets.json data-next/
docker volume create cortex_next_workspace
docker run --rm -v cortex_ts_workspace:/from:ro -v cortex_next_workspace:/to alpine cp -a /from/. /to/
docker compose up --build
```

The first boot of the copy runs the [migration](#upgrading-from-the-previous-design) against the copy only. The live instance, its data and its volume are not touched. `data-next/` is gitignored.

## Back up and restore

State is in `./data` (a bind mount) and the workspace Docker volume (`cortex_ts_workspace` by default; `WORKSPACE_VOLUME` renames it). The volume holds `memory/`, `skills/`, `chats/`, `projects/` and `archive/`. `app` does not mount it.

| Path in `data/` | Contents |
|---|---|
| `auth.json` | Password hash, TOTP secret, recovery code hashes |
| `cortex.db` | Sessions index, jobs, projects, secret switches and uses, login sessions |
| `runs.db` | The run store: every conversation, tool call, approval and compaction |
| `config.toml` | Runtime config overrides |
| `vault.json.enc` | Encrypted secrets |
| `.secrets.json` | Generated vault password and `EXEC_TOKEN`. Losing it while `vault.json.enc` survives orphans every secret |
| `box/token` | Copy of `EXEC_TOKEN` for the box, rewritten at every boot |
| `legacy-migrated.json` | Marker that the previous design's data was moved |

Back up with `app` stopped so the databases are not mid-write:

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

Chats are archived, never deleted (the run record is append-only), so `runs.db` only grows.

## Upgrading from the previous design

The previous design kept every step in an `events` table, ran a sandbox container per chat and kept skills as approved TypeScript. The first boot of the new version, once the box answers, does this once (`app/src/migrate/legacy.ts`); the repo is tagged `pre-pi-durable` at the exact commit the previous design ran from (check it out to go back; the migration's backup of `cortex.db` is the matching data):

1. Backs up `cortex.db` to `data/cortex.db.pre-next-design.bak`.
2. Exports every old chat to a markdown file in `/workspace/archive/chats/` and checks the count before removing anything. Old per-chat files from `data/session-data/` go to `/workspace/archive/files/<id>/`.
3. Moves the old per-chat workspaces (`sessions/<id>`) to `/workspace/archive/workspaces/<id>`, and the global `shared/` folder into a project called "Shared files".
4. Converts `memory.json` to `/workspace/memory/memory.md` (the file is kept as `memory.json.migrated`).
5. Copies the built-in skills into `/workspace/skills/` (`SKILL.md` plus a `run.ts` script). Your own skills are copied with a generated `SKILL.md` and the original TypeScript in `legacy/`; that code called helpers that no longer exist, so rewrite what you need.
6. Turns each exec env var (`exec_env:NAME` in the vault) into a vault secret `NAME` with its shell switch on.
7. Removes the old chats from the index, drops the `events`, `events_fts`, `skills` and `processes` tables, and writes `data/legacy-migrated.json`.

Old chats are not resumable; they start fresh in the new design and the archive is how you read the old ones. If the box is not reachable the migration is skipped and runs on the next start.

To start over, stop the stack, delete `data/runs.db` and the workspace volume, and remove the `sessions` rows in `cortex.db` (or restore `cortex.db.pre-next-design.bak` and delete `data/legacy-migrated.json` to run the migration again).
