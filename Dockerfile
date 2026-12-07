# syntax=docker/dockerfile:1
# One image for every role: `cortex core`, `cortex box`, or `cortex all` (both in one container, the default). compose.yml runs core and box as two containers.

# The built web app is the same on every platform, so this stage runs on the builder's own.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.3 AS web
WORKDIR /app
COPY package.json bun.lock bunfig.toml tsconfig.base.json ./
COPY shared/package.json shared/
COPY core/package.json core/
COPY box/package.json box/
COPY web/package.json web/
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --filter ./web
COPY shared/src shared/src
COPY web web
RUN cd web && bun run build

FROM oven/bun:1.4.3
# Core: Debian's chromium for the browser tool (agent-browser's own download has no linux/arm64 build). `cortex all`: tini as PID 1, setpriv from util-linux.
# The box: everyday shell tools for the agent; the build fails if one is missing, so the list cannot drift from the image.
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium fonts-liberation tini util-linux \
      git curl wget ca-certificates gnupg openssh-client build-essential procps \
      ripgrep fd-find jq sqlite3 tree zip unzip rsync poppler-utils python3 python-is-python3 \
    && ln -s "$(command -v fdfind)" /usr/local/bin/fd \
    && rm -rf /var/lib/apt/lists/*
RUN curl -LsSf https://astral.sh/uv/install.sh | sh && mv /root/.local/bin/uv /root/.local/bin/uvx /usr/local/bin/
RUN for t in git uv uvx bun curl wget ssh rg fd jq sqlite3 tree zip unzip rsync pdftotext make gcc python3 python ps chromium tini setpriv; do \
      command -v "$t" >/dev/null || { echo "tool missing: $t" >&2; exit 1; }; done
RUN git config --system user.name "Cortex" && git config --system user.email "cortex@localhost" \
 && git config --system init.defaultBranch main && git config --system --add safe.directory '*'
# `cortex all` runs the box and the browser each under a user of its own; neither can enter the other's home.
RUN useradd --uid 10001 --user-group --create-home --home-dir /home/box --shell /bin/bash box \
 && useradd --uid 10002 --user-group --create-home --home-dir /home/browser --shell /usr/sbin/nologin browser \
 && install -d -o browser -g browser -m 700 /home/browser/tmp && chmod 700 /home/box /home/browser
ENV AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app
COPY package.json bun.lock bunfig.toml tsconfig.base.json ./
COPY shared/package.json shared/
COPY core/package.json core/
COPY box/package.json box/
COPY web/package.json web/
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --production --filter ./core --filter ./box
COPY shared/src shared/src
COPY core/src core/src
COPY box/src box/src
COPY --from=web /app/web/dist web/dist
COPY --chmod=755 scripts/cortex.sh /usr/local/bin/cortex

ENV CORTEX_DATA=/data CORTEX_BIND=0.0.0.0
EXPOSE 8792
# Core answers on its admin socket; a box-only container's daemon is asked instead.
HEALTHCHECK --interval=5s --timeout=3s --start-period=20s --retries=12 CMD ["cortex", "health"]
ENTRYPOINT ["tini", "--", "cortex"]
CMD ["all"]
