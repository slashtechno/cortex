# syntax=docker/dockerfile:1
# app — holds the vault, event log, model calls, MCP client, scheduler, web
# server. Never runs agent-authored/arbitrary shell code. See
# claude-plans/wise-napping-island.md for the two-container trust boundary.
FROM oven/bun:1 AS base
WORKDIR /repo

COPY package.json bun.lock* ./
COPY app/package.json app/
COPY exec/package.json exec/
COPY web/package.json web/
COPY shared/package.json shared/
# Cache mount persists bun's package download cache across builds (a fresh
# checkout wouldn't otherwise have it) — a lockfile change re-resolves deps
# but doesn't re-download every package from the registry.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile || bun install

COPY shared shared
COPY app app
# exec/ (full source) and Dockerfile.exec itself: otherwise unused by `app`, copied here solely so
# sandbox/manager.ts's ensureExecImage() has a build context to run `docker build -f
# Dockerfile.exec` against via the host docker socket already bind-mounted below — no separate
# source checkout needed to self-build the sandbox image at boot.
COPY exec exec
COPY Dockerfile.exec .
COPY config.toml EXTENDING.md .

# agent-browser: the CLI browser_* tools shell out to (see
# app/src/browser/agentBrowser.ts's module docstring) — a real npm package
# (agent-browser.dev), installed globally so it's on PATH regardless of
# WORKDIR. Two modes: real-browser sessions pass --cdp to attach to the
# user's own Chrome; every other session uses agent-browser's own isolated
# Chromium. `agent-browser install`'s bundled "Chrome for Testing" download
# has no Linux ARM64 build, so this installs Debian's `chromium` package
# instead and points agent-browser at it via AGENT_BROWSER_EXECUTABLE_PATH
# (see agent-browser --help) — works on both amd64 and arm64 hosts.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --global agent-browser
# sqlite3: the CLI's `.recover` command, used by db/recover.ts to salvage a
# corrupted database at boot — not exposed through bun:sqlite's C API, only
# the shell tool.
#
# docker-ce-cli + the host's /var/run/docker.sock (bind-mounted in
# docker-compose.yml): sandbox/manager.ts shells out to `docker` to create/destroy each session's
# own disposable sandbox container on the host's Docker daemon — this is the accepted trade-off
# named in that file's header comment (app compromise already means vault/DB compromise; the
# sandbox itself has no path to this socket, only to the egress proxy) — see ARCHITECTURE.md.
# docker-buildx-plugin: `docker-ce-cli` alone doesn't understand `# syntax=docker/dockerfile:1` or
# `RUN --mount=type=cache` (both BuildKit-only) — manager.ts's ensureExecImage() builds
# Dockerfile.exec, which uses both, so without this plugin that build fails (or silently falls
# back to the legacy builder and rejects `--mount`) on every first boot.
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium sqlite3 ca-certificates curl gnupg && \
    install -m 0755 -d /etc/apt/keyrings && \
    curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc && \
    chmod a+r /etc/apt/keyrings/docker.asc && \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo $VERSION_CODENAME) stable" \
      > /etc/apt/sources.list.d/docker.list && \
    apt-get update && apt-get install -y --no-install-recommends docker-ce-cli docker-buildx-plugin && \
    rm -rf /var/lib/apt/lists/*
ENV AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /repo/app

# Fixed, deployment-invariant given this image's own COPY layout above —
# every one of these is always /repo/data/... or http://exec:8104 in any
# deployment using this Dockerfile with docker-compose.yml's topology, so
# baking them here means compose.yml only needs to override what's actually
# host-specific (EXEC_TOKEN, the ./data and ./.env bind mounts). A
# deployment with a genuinely different layout can still override any of
# these via compose.yml's environment: block, same as before.
ENV CORTEX_DB_PATH=/repo/data/cortex.db \
    CORTEX_AUTH_PATH=/repo/data/auth.json \
    CORTEX_VAULT_PATH=/repo/data/vault.json.enc \
    CORTEX_CONFIG_PATH=/repo/config.toml \
    CORTEX_CONFIG_OVERRIDE_PATH=/repo/data/config.toml \
    CORTEX_SKILLS_PROPOSED_DIR=/repo/data/skills-proposed \
    CORTEX_SKILLS_ACTIVE_DIR=/repo/data/skills \
    CORTEX_WORKSPACE_PATH=/repo/data/workspace \
    CORTEX_SESSION_DATA_PATH=/repo/data/session-data

# CORTEX_TRUST_PROXY trusts X-Forwarded-For for rate-limiting/audit purposes
# (auth/middleware.ts) — correct ONLY behind a real reverse proxy that sets
# it honestly, which docker-compose.yml's `web` (Caddy) does. Baked here
# because this image is only ever built for that topology; a deployment
# that exposes `app` directly to untrusted clients MUST override this to
# unset/0 in its own compose.yml, or a client can spoof its own source IP
# past the rate limiter.
ENV CORTEX_TRUST_PROXY=1

EXPOSE 8102
CMD ["bun", "run", "src/server.ts"]
