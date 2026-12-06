# Development

Needs Bun 1.4 and, for the browser tool, a local Chrome or Chromium.

```sh
bun install
bun run dev
```

`bun run dev` starts every workspace's dev script in parallel: core on `127.0.0.1:8792`, the box daemon on `127.0.0.1:8793` over `.dev/data/work`, and Vite on `http://localhost:5173`, which proxies `/api` to core and stands in for the gateway's route to ports, on this machine. Data lives in `.dev/data`; delete the folder to start over.

- The first password: `bun core/src/cli.ts password show`.
- `CORTEX_OLLAMA_URL=http://localhost:11434 bun run dev` adds that Ollama as the first provider, so setup can be skipped.
- On macOS the development box runs each command under `sandbox-exec` so it cannot write the skills folder. On Linux there is no such sandbox and the box logs a warning.
- `/gallery` (development builds only) shows every screen state with fixture data, for checking layouts at 390, 768 and 1280 px in both themes.

## Checks

| Command | Does |
|---|---|
| `bun test` | Every test, offline: core with fake ports, the box daemon, the reducer, web components with happy-dom. |
| `bun run typecheck` | `tsc --noEmit` for each workspace and the service worker. |
| `bun run lint` | Biome: lint and formatting, without writing. `bun run format` writes the formatting. |
| `bun run docs:check` | Fails when `docs/reference.md` is stale; `bun run docs:gen` rewrites it. |
| `bun run check` | Lint, typecheck and docs check. CI runs these, the tests and an image build on every push and pull request. |

Live tests call a real model and are skipped unless asked for: `CORTEX_LIVE_REVIEW=1 bun test core/test/live` runs the reviewer against the 49-call fixture (`REVIEW_URL` and `REVIEW_MODEL` choose the server and model). `CORTEX_LIVE_IMAP=imap://user@127.0.0.1:3143 IMAP_PASS=... bun test core/test/live/mail.test.ts` runs the mail adapter against a real IMAP server, such as a GreenMail container.

The browser test in `core/test/browserEgress.test.ts` drives a real Chromium when one is installed, and is skipped otherwise.

## Images

```sh
docker compose -f compose.yml -f compose.dev.yml up --build --wait
```

builds the three images from the checkout (`cortex-core:dev` and so on) instead of pulling released ones. Add `-p <name>` to keep a test stack's volumes apart from a real one, and `CORTEX_PORT` to move it off 8791.

## Releases

Pushing a tag `vX.Y.Z` runs `.github/workflows/release.yml`: it builds the gateway, core and box images for amd64 and arm64, pushes them to GHCR tagged `X.Y.Z`, `X.Y`, `X` and `latest`, and drafts a GitHub release with notes and `compose.yml` attached. Before tagging, set the version in `package.json` and the image tags in `compose.yml` to `X.Y.Z`; the workflow fails when they differ from the tag.

## Conventions

- Dependencies are pinned exactly, and each version was published at least 7 days before it is added.
- Comments are one line explaining a non-obvious why.
- UI copy says what a thing is or does, in sentence case, with no first person and no emoji; icons are lucide.
- Every screen works from 390 px wide.
