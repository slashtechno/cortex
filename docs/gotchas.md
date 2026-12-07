# Gotchas

Details that caused bugs or are easy to break. Read before changing the store, the loop, the gate, the box, the browser, Docker files, dependencies or tests.

| Area | Trap |
|---|---|
| Store | `cortex.db` uses `journal_mode = DELETE` and `locking_mode = EXCLUSIVE` (`core/src/store/db.ts`). WAL's shared memory does not survive Docker Desktop bind mounts, and the lock is what makes "a run owned by another boot id is orphaned" true. Do not switch either. |
| Store | Because core holds the lock, the CLI cannot open the database while core runs. `cortex password reset` and `set` go through core's admin socket (`<data>/core.sock`); `cortex restore` refuses while the socket answers. A new CLI command that writes must do the same. |
| Store | Every table needs a `NOT NULL ... ON DELETE CASCADE` chain to `home` or `SET NULL` for optional links; `core/test/schema.test.ts` fails otherwise. Rows are created before the folders or processes they own, or the reconciler removes them. |
| Store | `bun:sqlite`'s `changes` also counts rows changed by cascades and triggers, so test `changes > 0`, never `=== 1`. |
| Versions | The version in the root `package.json` keys the snapshot before migrating and the refusal to downgrade. Bump it with any change that adds a migration; a test build with an old version against newer data refuses to start. |
| Log | The event log is append-only except edit-and-retry, which deletes events after a `seq` and bumps the task's `epoch`. Code that caches by `seq` must check `epoch`. The view comes only from the reducer in `shared/src/view.ts`. |
| Loop | Automatic compaction is decided from the log: a summary `context.set` with no `message.assistant` after it blocks another one (`compactedSinceStep` in `core/src/loop/compact.ts`). Keep that rule, or a takeover or a context-length retry can compact in a loop. Ollama may cut a prompt past `num_ctx` without an error, so the `compactAt` threshold (80% recommended), not the retry, is what protects local models. |
| Tools | A task's tool list is frozen in its first `context.set`: a new or changed tool reaches new tasks only. Declare `replay: "safe"` only when a rerun after a crash is harmless. A tool whose `gate` returns null never asks, in either mode. |
| Gate | The command reader in `core/src/gate/parse.ts` is ours and fail-closed. Add a command to the read-only list only if it reads no config, rc file or helper from the workspace or home and starts no pager or program. |
| Box | Core never mounts the workspace. Files go through the `Box` port; paths from users are confined by the box daemon. A command's environment is per call; the box stores no secrets. |
| Browser | Chromium runs in core and reaches the network only through the egress proxy (`core/src/adapters/browser/egressProxy.ts`). Keep the launch flags in `launchArgs` together; dropping `--proxy-bypass-list=<-loopback>` lets pages reach core's loopback. agent-browser is started as `bun <launcher>`; its native binary comes from the platform package in the lockfile. |
| Browser | The core image uses Debian's `chromium` through `AGENT_BROWSER_EXECUTABLE_PATH`: agent-browser's own Chrome download has no linux/arm64 build. |
| Reviewer | The AI SDK names the API `experimental_decide` with `Experimental_DecisionModelV4.doDecide`; import the types from `@ai-sdk/provider`. There is no Ollama provider for it, so `adapters/decision/ollamaDecision.ts` is ours. A call is never clipped before review: a long one asks. |
| Models | Ollama's `num_ctx` is sent on every request, since a change between requests reloads the model. `keep_alive` defaults to 15 minutes; forever pins memory on a laptop. |
| Math | `katex` (the stylesheet) is pinned to the version `rehype-katex` renders with; a newer stylesheet garbles fractions and exponents. |
| Docker | The Dockerfile pins `oven/bun:1.4.3`; Bun 1.3 buffered large transfers in memory instead of applying backpressure. Never loosen the pin to `oven/bun:1`. |
| Compose | `compose.yml` has no top-level `name:`; volumes are named by the project (`cortex_data`), and so is the image tag (`cortex:cortex`), so a test stack's build never replaces the live image. Test stacks use `-p <name>` and a folder without the real `.env`, which Compose reads automatically. |
| Front | `core/src/http/front.ts` is the only router: Cortex's names get the web app and `/api`, a `p<port>` name goes to the box. Match order matters (a port name under the IP DNS domain before Cortex's names), and the session cookie is stripped on WebSocket upgrades too. Keep the CSP on the web app only, never on `/api` or ports. |
| One container | `cortex all` relies on uids, not networks: the box and the browser each run as their own user through `setpriv`, and core refuses peers at its own addresses. Anything core writes at the top of the data folder must stay root-only (`prepareData` in `core/src/system/allInOne.ts`); `work` is the box's. A new listener on loopback is reachable by the box there. |
| Dependencies | Pinned exactly, each published at least 7 days before it is added. |
| Tests | `bun test` from the root runs everything offline. Core tests build modules with `rig()` (`core/test/helpers.ts`) and fake ports; nothing is preloaded, so each test passes its own data folder. Live-model tests are skipped unless their variable is set. |
