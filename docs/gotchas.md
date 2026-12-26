# Gotchas

Details that caused bugs or are easy to break. Read before changing the store, the loop, the gate, the box, the browser, Docker files, dependencies or tests.

## Store and versions

- `cortex.db` uses `journal_mode = DELETE` and `locking_mode = EXCLUSIVE` (`core/src/store/db.ts`). The lock keeps a second core out, so a run found unfinished at start was left by a process that is gone; without it, two cores would drive the same runs. `DELETE` keeps the database in one file, so a copy of a stopped data folder is whole.
- Because core holds the lock, the CLI cannot open the database while core runs. `cortex password reset`, `set` and `db copy` go through core's admin socket (`<data>/core.sock`); `cortex restore` refuses while the socket answers. A new CLI command that writes must do the same.
- Every table needs a `NOT NULL ... ON DELETE CASCADE` chain to `home` or `SET NULL` for optional links; `core/test/schema.test.ts` fails otherwise. Rows are created before the folders or processes they own, or the reconciler removes them. dbmate runs migrations with foreign keys off and SQLite ignores the pragma inside a transaction, so a migration whose `DELETE` must cascade is `transaction:false` and turns them on before its own `BEGIN` and off after `COMMIT` (`20261228100000_home_is_derived.sql`).
- FTS5 keeps a deleted row's words until a merge, so `tidySearch` runs `optimize` before the nightly backup. Do not turn on its `secure-delete`: deleting a chat of 1,500 long messages took a minute instead of 0.4 s, with core blocked.
- `bun:sqlite`'s `changes` also counts rows changed by cascades and triggers, so test `changes > 0`, never `=== 1`.

## Log and loop

- The event log is append-only except edit-and-retry, which deletes events after a `seq` and bumps the task's `epoch`. Code that caches by `seq` must check `epoch`. The view comes only from the reducer in `shared/src/view.ts`.
- **The prefix stays byte for byte until a compaction,** so a local server's cache holds. Changed notes, skills or project reach a task as a `context.updated` after the conversation. Rebuilding the prefix would make a long task re-read its whole history.
- **A step's reasoning goes back to the model,** or it repeats work it already did (and DeepSeek refuses the request). Past a compaction only its end is sent, because one long thought could refill a small window. Some templates drop older reasoning, so our token count can run high: that compacts early, which is the safe side.
- **No time in the prefix:** a model reads a clock there as the time now, however old it is. Inputs from the log (a message, a notice, a staged call's outcome, a compaction's summary) start with their event's time on the user's clock, with its offset: the only time a model is given. Nothing is added to a tool result, or a model reads it as the end of the file it opened, nor to a reply, or models copy it. The cost is that a long run knows when it was last written to, not the minute it is; `in_minutes` counts from now, and a command can read the time.
- **A failed model request is sent again in one place,** `core/src/loop/retry.ts`, so the AI SDK's own retry is off for streams; with both on, the tries multiply.
- Automatic compaction is decided from the log: a summary `context.set` with no `message.assistant` after it blocks another one (`compactedSinceStep` in `core/src/loop/compact.ts`). Keep that rule, or a takeover or a context-length retry can compact in a loop. Ollama may cut a prompt past `num_ctx` without an error, so the `compactAt` threshold (80% recommended), not the retry, is what protects local models.

## Tools

- A run whose tools differ from its task's latest `context.set` appends one with the same system text and the current tools, so tool lists must come out in a stable order or every run appends one. Declare `replay: "safe"` only when a rerun after a crash is harmless. A tool whose `gate` returns null never asks, in either mode.

## Gate and reviewer

- The command reader in `core/src/gate/parse.ts` is ours and fail-closed. Add a command to the read-only list only if it reads no config, rc file or helper from the workspace or home and starts no pager or program.
- The AI SDK names the API `experimental_decide` with `Experimental_DecisionModelV4.doDecide`; import the types from `@ai-sdk/provider`. There is no Ollama provider for it, so `adapters/decision/ollamaDecision.ts` is ours. A call is never clipped before review: a long one asks.

## Models

- An Ollama provider's context window, when set, is sent as `num_ctx` on every request, since a change between requests reloads the model; empty sends none and the server's own setting (`OLLAMA_CONTEXT_LENGTH`) applies. `keep_alive` defaults to 15 minutes; forever pins memory on a laptop. A structured call sends both `format` and the answer tool: cloud models ignore `format` and small local ones skip the tool. An answer that still fails its schema gets one repair request carrying the error. Only a model whose `/api/show` lacks `tools` gets `format` alone, since it refuses a request with tools.

## Box

- Core never mounts the workspace. Files go through the `Box` port; paths from users are confined by the box daemon. A command's environment is per call; the box stores no secrets.

## Browser

- Chromium runs in core, where no command can read its sign-ins or drive it over CDP, and reaches the network only through the egress proxy (`core/src/net/egressProxy.ts`), since opening and reading a page never ask. Keep the launch flags in `launchArgs` together; dropping `--proxy-bypass-list=<-loopback>` lets pages reach core's loopback. agent-browser is started as `bun <launcher>`; its native binary comes from the platform package in the lockfile.
- The core image uses Debian's `chromium` through `AGENT_BROWSER_EXECUTABLE_PATH`: agent-browser's own Chrome download has no linux/arm64 build.

## Extension

- While a navigation is held with `Fetch`, the page's session answers nothing, `Page.getFrameTree` included: decide from what is already known (`nested` in `extension/src/tabs.ts`), or the tab hangs.
- A new tab on a site that is not allowed is closed as Chrome reports it, which may be after its first request left. Never claim that request is blocked.
- Test it with a throwaway profile and `--use-mock-keychain`, or macOS asks for the user's keychain. Google Chrome ignores `--load-extension`; use Chromium or Chrome for Testing. After a change to `extension/`, run the live test (`docs/development.md`).
- Chrome's permission question may close the popup, so whatever follows it runs in the worker (`permissions.onAdded`), never after the `await` in the popup.
- A reload leaves the old script running in open tabs with no `chrome.runtime.id`. It must end by itself, or it keeps the lock and the new one never connects.
- A tab a page opens is created inside its opener's group; one the user adds changes group later (`onUpdated` with `groupId`). Never treat being in the group as leave. A drag passes over groups, and Chrome refuses tab edits until the drop, which `settle` in `extension/src/tabs.ts` waits for.
- Raise `LINK_VERSION` when either side would misread the other: a sideloaded extension does not update itself, and the row then says it is out of date.
- The link's socket needs `LINK_MAX_BYTES` on the one handler in `http/front.ts`: Bun's 16 MB default closes the connection on a very large page, and the step then looks cut off.

## The front

- `core/src/http/front.ts` is the only router: Cortex's names get the web app and `/api`, a port's name goes through the app gate to the box. Cortex is never served under sslip.io, and the session and app cookies are stripped on WebSocket upgrades too. Proxy headers are read only from a `CORTEX_PROXY` peer, in front, and reach the API as `env.proxy`; never read `X-Forwarded-*` or `Remote-User` from the request elsewhere. Keep the CSP on the web app only, never on `/api` or ports.

## Web app

- An `sr-only` label is `absolute`, so it needs a `relative` parent: without one it is placed against the page, and labels in rows below the fold made the page taller than the window, so a wheel anywhere outside the message log scrolled the whole page (`StatusGlyph` in the sidebar).
- `katex` (the stylesheet) is pinned to the version `rehype-katex` renders with; a newer stylesheet garbles fractions and exponents.

## Docker and dependencies

- Bun is pinned exactly, in `package.json` and the Dockerfile: 1.3 buffered large transfers in memory instead of applying backpressure.
- `compose.yml` has no top-level `name:`; volumes are named by the project (`cortex_data`), and so is the image tag (`cortex:cortex`), so a test stack's build never replaces the live image. Test stacks use `-p <name>` and a folder without the real `.env`, which Compose reads automatically.
- `bunfig.toml` makes `bun add` pin exactly and refuse a release under 7 days old. Hold image and GitHub action pins to the same by hand.

## Tests

- `bun test` from the root runs everything offline. Core tests build modules with `rig()` (`core/test/helpers.ts`) and fake ports; nothing is preloaded, so each test passes its own data folder. Live-model tests are skipped unless their variable is set.
- Open a rig with `await using _ = r`, so its timers and database close even when the test fails. A test server binds `127.0.0.1`: `localhost` may resolve to IPv6 first.
