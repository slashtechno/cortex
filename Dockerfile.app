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
COPY config.toml .

WORKDIR /repo/app
EXPOSE 8102
CMD ["bun", "run", "src/server.ts"]
