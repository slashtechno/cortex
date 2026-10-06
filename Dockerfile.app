# syntax=docker/dockerfile:1
# app: vault, event log, model calls, MCP client, scheduler, API. Never runs agent-directed shell.
FROM oven/bun:1 AS base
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
# exec/ and Dockerfile.exec are the build context for sandbox/manager.ts's ensureExecImage().
COPY exec exec
COPY Dockerfile.exec .
COPY config.toml .
COPY docs/extending.md docs/extending.md

# agent-browser backs the browser_* tools. Its bundled Chrome has no Linux ARM64 build, so the
# image installs Debian's chromium and points agent-browser at it.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --global agent-browser
# sqlite3: db/recover.ts uses its `.recover` command, which bun:sqlite does not expose.
# docker-ce-cli talks to the host daemon over the bind-mounted socket to create sandbox containers.
# docker-buildx-plugin: Dockerfile.exec uses BuildKit-only syntax, which docker-ce-cli alone rejects.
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

# Paths fixed by this image's layout; docker-compose.yml overrides only what is host-specific.
ENV CORTEX_DATA_DIR=/repo/data

# Trusts X-Forwarded-For, which is only safe behind the Caddy `web` service. Unset it when
# exposing `app` directly, or clients can spoof their IP past the login rate limiter.
ENV CORTEX_TRUST_PROXY=1

EXPOSE 8102
CMD ["bun", "run", "src/server.ts"]
