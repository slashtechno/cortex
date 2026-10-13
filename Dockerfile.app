# syntax=docker/dockerfile:1
# app: vault, run store, model calls, MCP client, scheduler, API. Never runs agent-directed shell or touches the workspace.
FROM oven/bun:1.4.3 AS base
WORKDIR /repo

COPY package.json bun.lock* ./
COPY app/package.json app/
COPY exec/package.json exec/
COPY web/package.json web/
COPY shared/package.json shared/
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile || bun install

COPY shared shared
COPY app app
COPY config.toml .

# agent-browser backs the browser_* tools. Its bundled Chrome has no Linux ARM64 build, so the
# image installs Debian's chromium and points agent-browser at it.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --global agent-browser
# sqlite3: db/recover.ts uses its `.recover` command, which bun:sqlite does not expose.
RUN apt-get update && apt-get install -y --no-install-recommends chromium sqlite3 ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
ENV AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /repo/app

# Paths fixed by this image's layout; docker-compose.yml overrides only what is host-specific.
ENV CORTEX_DATA_DIR=/repo/data

# Trusts X-Forwarded-For, which is only safe behind the Caddy `web` service. Unset it when
# exposing `app` directly, or clients can spoof their IP past the login rate limiter.
ENV CORTEX_TRUST_PROXY=1

EXPOSE 8102
CMD ["bun", "run", "src/server.ts"]
