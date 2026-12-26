# syntax=docker/dockerfile:1
# One image for both roles: `cortex core` and `cortex box`. compose.yml runs them as two containers.

# The same version as packageManager in package.json, which a FROM line cannot read.
ARG BUN_VERSION=1.4.3

# The built web app is the same on every platform, so this stage runs on the builder's own.
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION} AS web
WORKDIR /app
COPY package.json bun.lock bunfig.toml tsconfig.base.json ./
COPY shared/package.json shared/
COPY core/package.json core/
COPY box/package.json box/
COPY web/package.json web/
COPY extension/package.json extension/
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --filter ./web --filter ./extension
COPY shared/src shared/src
COPY web web
COPY extension extension
RUN cd web && bun run build

# Of its own, so the weekly build, which renews the last stage, leaves this layer as it was.
FROM oven/bun:${BUN_VERSION} AS deps
WORKDIR /app
COPY package.json bun.lock bunfig.toml tsconfig.base.json ./
COPY shared/package.json shared/
COPY core/package.json core/
COPY box/package.json box/
COPY web/package.json web/
COPY extension/package.json extension/
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --production --filter ./core --filter ./box

# The box: everyday shell tools for the agent; the build fails if one is missing, so the list cannot drift from the image. tini as PID 1 reaps orphaned processes.
# LibreOffice opens and renders Office files; Carlito and Caladea have the widths of Calibri and Cambria, so a render shows the real line breaks.
# zip marks file names as UTF-8, so they open right elsewhere, only when the en_US.UTF-8 locale exists.
# What chromium needs is here too, since it changes far less often than chromium: the weekly build then replaces a small layer, not all of it.
FROM oven/bun:${BUN_VERSION} AS tools
RUN apt-get update && apt-get upgrade -y --no-install-recommends && apt-get install -y --no-install-recommends \
      $(apt-get install -s --no-install-recommends chromium | awk '/^Inst/ && $2 !~ /^chromium/ {print $2}') \
      fonts-liberation tini \
      git curl wget ca-certificates gnupg openssh-client build-essential procps \
      ripgrep fd-find jq sqlite3 tree zip unzip rsync poppler-utils python3 python-is-python3 \
      libreoffice-impress-nogui libreoffice-writer-nogui libreoffice-calc-nogui fonts-crosextra-carlito fonts-crosextra-caladea locales \
    && localedef -i en_US -f UTF-8 en_US.UTF-8 \
    && ln -s "$(command -v fdfind)" /usr/local/bin/fd \
    && rm -rf /var/lib/apt/lists/*

# Core: Debian's chromium for the browser tool (agent-browser's own download has no linux/arm64 build).
FROM tools AS browser
RUN apt-get update && apt-get install -y --no-install-recommends chromium && rm -rf /var/lib/apt/lists/*

FROM browser AS final
COPY --from=ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f /uv /uvx /usr/local/bin/
# There is no pip; a pip command says what to run instead, so the agent learns it where it fails.
RUN printf '#!/bin/sh\necho "pip is not installed. Use uv: uv run --with <package> python script.py for a script, or uv init then uv add <package> for a project." >&2\nexit 127\n' > /usr/local/bin/pip \
 && chmod +x /usr/local/bin/pip && ln -s pip /usr/local/bin/pip3
RUN for t in git uv uvx bun curl wget ssh rg fd jq sqlite3 tree zip unzip rsync pdftotext soffice make gcc python3 python ps chromium tini; do \
      command -v "$t" >/dev/null || { echo "tool missing: $t" >&2; exit 1; }; done
RUN git config --system user.name "Cortex" && git config --system user.email "cortex@localhost" \
 && git config --system init.defaultBranch main && git config --system --add safe.directory '*'
ENV AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app
COPY --from=deps /app ./
COPY shared/src shared/src
COPY core/src core/src
COPY box/src box/src
COPY --from=web /app/web/dist web/dist
COPY --chmod=755 scripts/cortex.sh /usr/local/bin/cortex

ENV CORTEX_DATA=/data CORTEX_WORK=/work CORTEX_BIND=0.0.0.0
EXPOSE 8792
# Core answers on its admin socket; a box-only container's daemon is asked instead. A small host busy unpacking an image needs the longer timeout and start.
HEALTHCHECK --interval=5s --timeout=10s --start-period=2m --retries=12 CMD ["cortex", "health"]
ENTRYPOINT ["tini", "--", "cortex"]
CMD ["core"]
