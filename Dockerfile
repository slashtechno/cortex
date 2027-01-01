# Built once, on the processor at hand, for every kind: nothing it needs is compiled (ssh2 can do without). So the second part runs nothing.
FROM --platform=$BUILDPLATFORM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
# The page is built by now, and what is optional is a Claude Code for this machine: agents run in boxes.
RUN npm run build && npm prune --omit=dev --omit=optional && mkdir /data

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production CORTEX_HOST=0.0.0.0 CORTEX_DATA=/data
# What the computer is called from in here, for a model server that runs on it.
ENV CORTEX_COMPUTER=host.docker.internal
COPY --from=build --chown=root:root /app .
COPY --from=build --chown=node:node /data /data
USER node
VOLUME /data
HEALTHCHECK --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.CORTEX_PORT ?? 8792)).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/main.ts"]
