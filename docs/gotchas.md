# Gotchas

Details that caused bugs. Read before changing the runtime adapter, approvals, the box, the vault, the system prompt, Docker files or tests.

| Area | Trap |
|---|---|
| Run store | `runs.db` uses `journal_mode = DELETE`. WAL's shared memory file corrupted a database on Docker Desktop bind mounts (`app/src/runtime/piDurable/bunSqlite.ts`, `app/src/db/client.ts`). Do not switch it. |
| Run store | Pi Durable has no `bun:sqlite` adapter and no `node:sqlite` under Bun; `bunSqlite.ts` implements its `SqliteDatabase` facade and passes `registerStorageConformance`. Never import `@earendil-works/pi-durable/storage/sqlite/node`. |
| Ids | Pi Durable ids (conversation, entry, task) are numbers. `sessions.conversation_id` stores them as text; the adapter converts with `Number(id)`. |
| Approvals | A `beforeTool` hook cannot write state, and a blocked call is final. So the approval gate runs inside the tool's `execute` (`runtime/piDurable/tools.ts`), where `api.commit` can record a pending approval. Do not move the check to a hook. |
| Approvals | A grant covers one retry of the exact tool and arguments (hash), for an hour, and is consumed on use. The check for a grant runs before the policy so an auto-mode retry cannot be re-judged differently. |
| Resume | A model must be registered with pi-ai before its conversation resumes or is submitted to, or the run ends silently with submission reason `no_model`. `runtime.start()` registers models for unfinished tasks before `harness.resume()`, and `submit` and `decide` register the chat's model first. `startRuntime()` must call `start()`. |
| Views | A run that ended with the user's message, thinking or a tool call as the last item did not finish. `deriveView` reports ERROR so Resume shows. Stopping on purpose is a tool aborted ("was aborted") or the "Stopped by the user." note; `report_blocked` is allowed to end on its tool call. |
| Views | `runtime.view()` derives from the live state; the stream and `watch` are throttled to about 80 ms. Read with `view()` after a change. |
| Stop | `abort()` waits until the chat is idle. On the real stack it took about 4.5 s with a running command (19 ms with the scripted model). Tracked in [roadmap.md](./roadmap.md). |
| Attachments | Files travel as a `[Attached files]` footer in the message text (`withAttachments`), and scheduler messages start with `[scheduled]`, `[heartbeat]` or `[system]` (`tagSource`). `deriveView` parses both. Change them in `shared/src/chatView.ts` only. |
| Box | The daemon authenticates every call with `EXEC_TOKEN`, from the environment or `EXEC_TOKEN_FILE`. `app` writes `data/box/token` at each boot. A command's env is per call and is not stored in the box. |
| Box | `app` does not mount the workspace. Anything that reads or writes a file goes through `getBox().fs(cwd)`; paths from users are confined with `cleanPath` in `routes/files.ts` and served with `nosniff` and `Content-Security-Policy: sandbox`. |
| Decision model | The AI SDK names the API `experimental_decide` with `Experimental_DecisionModelV4.doDecide`; it was `experimental_evaluate` / `doEvaluate` in earlier 7.0.x releases. Import the V4 types from `@ai-sdk/provider`. There is no Ollama provider, so `policy/ollamaDecision.ts` is ours. A call is never clipped before review (`max_chars`). |
| Ollama | Ollama's `/v1` ignores `num_ctx`. Set `OLLAMA_CONTEXT_LENGTH` on the server. `ollama-native` providers have their base URL rewritten from `/api` to `/v1` for pi-ai. |
| Deps | `bunfig.toml` holds new releases for 7 days. For trusted packages (Pi Durable, pi-ai, chord, `ai`) pass `--minimum-release-age=0` to `bun add` and `bun remove`, and pin them exactly. |
| Vault | The password derives the key and cannot be rotated once secrets exist. `mcp_oauth_state:*` keys are internal: they never list on the Vault page and a command cannot ask for them. |
| System prompt | One small prompt (`runtime/systemPrompt.ts`). A per-chat paragraph names the folders. Do not add a paragraph per feature; a move changes it, which re-sends a system entry, and `note()` tells the model the paths changed. |
| Math | `Markdown.tsx` typesets `$$..$$`, `\(..\)` and `\[..\]` with KaTeX (`remark-math-extended`; self-hosted CSS and fonts). A single `$` is never math, so prices stay text; a backslash escapes a delimiter. |
| Docker | `Dockerfile.box` installs only `exec`'s dependencies (`--filter ./exec`). The app image does not contain the box daemon's tools. No Docker socket anywhere. |
| Deleting | `sessions/delete.ts` is the one place that removes a chat or project, and a running chat is refused (409). `app/test/db/deletion.test.ts` fails when a column named `session_id`, `project_id`, `job_id`, `conversation_id` or `target_session_id` appears without a foreign-key rule or an entry in its `HANDLED` list. Add the cleanup to `removeChat` or `deleteProject` first, then the entry. |
| Deleting | Pi Durable has no delete, so `runtime/piDurable/deleteConversation.ts` deletes from its tables by name. It refuses an unknown `durable_schema` version and a conversation that owns others; `deleteConversation.test.ts` checks every non-`durable_` table returns to empty. Re-check both after bumping the package. |
| Storage | Reclaim space (`storage/vacuum.ts`) runs `VACUUM` on both databases and needs free disk about the size of the larger one. |
| Tests | Run `bun test` from the repo root: `bunfig.toml` preloads `app/test/setup.ts`, which sets the data dir and vault password. Running it from `app/` fails with "CORTEX_VAULT_PASSWORD not set". Route tests use `installFakes()` (`app/test/helpers/fakeRuntime.ts`): an in-memory runtime and box. The agent itself is tested in `app/test/runtime/` against the real box daemon in process. |
| Tests | `app/test/setup.ts` sets `CORTEX_SKIP_BOX_SETUP=1` so importing the app does not wait for a box. Tests that touch `mock.module` go through `app/test/helpers/mockModule.ts`. |

## Rewound turns

Edit and retry hide entries with `omit` edits instead of deleting them, so the run store still holds them. Any new code that reads a conversation's raw entries must skip `omittedIds(entries)` (`runtime/piDurable/rewind.ts`); today only `deriveView` reads them, and everything else goes through `ChatView`. A message must be fully prepared (attachments read) before `rewind` runs, because the rewind cannot be undone.
