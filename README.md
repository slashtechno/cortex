# Cortex

A full-stack autonomous agent. Give it a goal and it works autonomously in the background — searching the web, reading/writing files, running commands, scheduling itself to wake up later. You review the results.

Built on LangChain v1 + LangGraph, JSON-file memory, MCP tool integration, SSE streaming, and a GitHub Primer dark HTMX UI.

---

## Run

```bash
cp .env.example .env
# Edit .env: set OLLAMA_TOKEN, CORTEX_VAULT_PASSWORD, CORTEX_PASSWORD
docker compose up -d
```

Open **http://localhost:18789**

The first time you start, Cortex prints a generated admin password to stderr. Find it with:

```bash
docker compose logs cortex 2>&1 | grep "Generated admin password"
```

### Restart

```bash
docker compose restart
```

### Rebuild after a code change

```bash
docker compose build cortex && docker compose up -d cortex
```

---

## Configure

### Environment variables (`.env`)

| Variable | Required | Description |
|---|---|---|
| `OLLAMA_TOKEN` | Yes | API token for Ollama Cloud models |
| `CORTEX_VAULT_PASSWORD` | Yes | Password for encrypting stored secrets (vault) |
| `CORTEX_PASSWORD` | No | Admin password. If unset, a random one is generated at startup |
| `CORTEX_DATA_DIR` | No | Where data lives (default `/app/data`). Must match the Docker volume mount |

### Global settings (web UI)

- **Settings → Model**: default Ollama Cloud model
- **Settings → Vault**: stored secrets (API keys, tokens)
- **Settings → Password**: change admin password
- **Settings → Thinking**: set reasoning effort (off/low/medium/high/max) per model

### `config.toml` (advanced)

Lives in the data volume at `config.toml`. The Settings UI writes to it, or edit it directly:

```toml
[model]
provider = "ollama-cloud"
default = "deepseek-v4"

[heartbeat]
enabled = false
interval_minutes = 30

[sessions]
retention_days = 30   # auto-prune sessions older than this
```

---

## Three modes

Switch modes with the pill in the chat header. Each persists across restarts.

| Mode | Tools | Network | Use case |
|---|---|---|---|
| 🔒 **Chat** | Read-only tools only | Proxy allowlist | Safe Q&A |
| 🌐 **Cowork Ask** | All tools | Proxy + per-session domain allowlist | Collaborative work |
| 🤖 **Cowork Full** | All tools | Direct internet | Full automation |

In Chat and Cowork Ask, the agent must request domain access before browsing a new site. A banner appears on the chat page — approve or deny.

---

## Update

Cortex rebuilds from source on `docker compose build`. To pull in new code or dependency changes:

```bash
docker compose pull          # new base images, if any
docker compose build cortex  # recompile + repackage
docker compose up -d cortex
```

For fully isolated rebuilds (no Docker layer cache):

```bash
docker compose build --no-cache cortex && docker compose up -d cortex
```

---

## Back up

Everything persistent lives in the `cortex_data` Docker volume (or your custom `CORTEX_DATA_DIR`):

```
cortex_data/
├── auth.json              # admin credentials
├── config.toml            # global settings
├── mode.json              # current mode
├── memory/
│   ├── sessions/          # conversation history
│   └── facts.json         # durable facts (remember tool)
├── skills/
│   ├── active/            # approved skills (full directory per skill)
│   ├── config/            # skill config values
│   ├── pending/           # awaiting review
│   └── rejected/          # rejected proposals
├── vault.json.enc         # encrypted secrets
├── vault_requests.json    # pending secret requests
├── schedule.json          # scheduled jobs
└── tasks_ledger.json      # autonomous-run history
```

**Back up the volume:**

```bash
docker run --rm \
  -v cortex_cortex_data:/data \
  -v $(pwd)/cortex_backup:/backup \
  alpine tar czf /backup/cortex_data.tar.gz -C /data .
```

**Or back up just the key files:**

```bash
docker exec cortex tar czf - -C /app/data \
  auth.json config.toml mode.json vault.json.enc \
  memory/facts.json skills/active skills/config \
  | tar xzf - -C ./cortex_backup
```

---

## Restore

Stop Cortex, clear or rename the old volume, then restore:

```bash
docker compose stop cortex

# Option A: full volume restore
docker run --rm \
  -v cortex_cortex_data:/data \
  -v $(pwd)/cortex_backup:/backup \
  sh -c 'rm -rf /data/* && tar xzf /backup/cortex_data.tar.gz -C /data'

# Option B: restore individual files
docker cp ./cortex_backup/vault.json.enc cortex:/app/data/
docker cp ./cortex_backup/auth.json cortex:/app/data/

docker compose up -d cortex
```

Skills in `skills/active/` and skill config in `skills/config/` are included in the full backup. The vault password (`CORTEX_VAULT_PASSWORD` in `.env`) must match the one used when the backup was made, or vault data will be unreadable.

---

## Extend it with skills

Cortex ships with a small built-in toolset and grows the rest at runtime. When the agent needs a capability it doesn't have, it writes a **skill** and proposes it. You review and approve it on the `/skills` page. Once approved, it's usable immediately — no rebuild.

A skill is a directory on the data volume. It can contain `SKILL.md` (guidance text), `skill.py` (Python tools), or both.

For full examples and the security rules for writing skills, see [EXTENDING.md](./EXTENDING.md).
