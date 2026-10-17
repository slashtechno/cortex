# Extending Cortex

Core stays small. The agent grows its own capability as skills (files in the workspace) and memory (notes), reaches outside services through connections, and you add a built-in tool or a runtime adapter only when a file cannot do the job.

| To add | Do this |
|---|---|
| A repeatable procedure | [A skill](#skills) |
| An outside service | [A connection](#connections) |
| A tool that must run in `app` | [A built-in tool](#built-in-tools) |
| A different agent runtime | [A runtime adapter](#runtime-adapters) |

## Skills

A skill is a folder in the workspace: `/workspace/skills/<name>/SKILL.md` plus any scripts. The agent reads the `SKILL.md` of a skill that matches its task and runs the scripts with `bash`. It writes new skills itself with the file tools; there is no proposal or approval step. You can edit them in Settings → Memory and skills, or in the box (`/workspace/skills`). Settings → Memory and skills also lists them read-only (name and description).

`SKILL.md` starts with front matter, then plain instructions:

```markdown
---
name: ics_calendar
description: Upcoming events from an ICS calendar feed.
---

# ICS Calendar
Run `echo '{"daysAhead": 7}' | bun /workspace/skills/ics_calendar/run.ts` with bash.
Call bash with `secrets: ["CALENDAR_ICS_URL"]` when that secret is set.
```

A script is an ordinary program (Bun, Python through `uv`, shell). It reads input from stdin or arguments and secrets from environment variables, and prints its result. The built-in skills in `app/builtin-skills/` (`deliver_email_to_self`, `ics_calendar`, `symbolic_math`) are the worked examples; they are copied into `/workspace/skills/` on boot when their folder is missing, and are yours to change afterwards.

### Secrets

A command asks for a vault secret by name:

```json
{ "command": "bun /workspace/skills/deliver_email_to_self/run.ts < msg.json", "secrets": ["IMAP_USER", "IMAP_PASS"] }
```

`app` passes exactly those names, as environment variables of that one command, and only if the secret's switch on the Vault page is on ("Commands can use this", off by default). A secret that is unknown or switched off makes the call fail with a message saying so. In strict mode the approval card lists the names. Each use is recorded. A script must not print or store a secret: output is kept as printed, there is no scrubber. Use narrow tokens.

### Memory

Memory is rows in the `memory` table, written by the `remember` and `forget` tools (`app/src/runtime/tools/memory.ts`) and listed in every chat's system prompt. `remember` takes an optional project slug; without one the note is user-wide.

## Connections

A connection is an MCP server (Connections page): URL, header secrets or OAuth, and a policy per tool. The agent sees each tool of an enabled connection as its own tool named `mcp__<service>__<tool>`. A service set to On under "Search for its tools" has them loaded on demand through `tool_search` for every model; Off offers them all up front. Default: small models search when the service has more than 10 tools, other models are offered all of them. Two connections whose names are the same after cleanup (`A-b`, `a_b`) are refused. Policy per tool is `allow`, `ask` or `deny`; unset, a tool the server declares read-only is `allow` and anything else is `ask`. Tokens stay in `app`.

## Model profiles

A profile (`shared/src/profiles.ts`) is a fixed bundle of limits for models with little room: how many characters of a connection result the model sees and how many tools a search returns. A tool reads `ctx.profile`; add a field to `ModelProfile` and to each entry in `MODEL_PROFILES`, never a per-tool constant.

`resolveProfile` (`app/src/models/profiles.ts`) picks per model: the profile assigned in Settings (`[providers.<id>] model_profiles`, model id to profile name), else `small` for an Ollama model under 10 billion parameters (read from `/api/show`), else `default`. An assignment naming a profile that no longer exists is ignored; one for a model the server stopped listing is shown in Settings with a Remove action. Editing a provider keeps its assignments and deleting it removes them.

## Built-in tools

Write a `ToolSpec` (`app/src/runtime/toolSpec.ts`) and add it to `builtinTools()` in `app/src/runtime/index.ts`:

```ts
const schema = z.object({ query: z.string() });

export const searchChatsTool: ToolSpec<typeof schema> = {
  name: "search_chats",
  description: "Full-text search across every chat's history.",
  schema,
  replay: "safe",   // a call interrupted by a restart may run again
  gate: (args, { sessionId }) => null,   // or { kind: "shell" | "connection-write" | "connection-read" | "human", summary, args }
  run: async (args, ctx) => ({ text: "..." }),
};
```

- `run` gets `ctx` (`sessionId`, `callId`, `signal`, `cwd`, `box`, `secrets`, `output`, `artifacts()`). Throwing gives the model an error result. `details.artifact` adds to the chat's artifacts: a run of them shares one transcript card, and each is a row in the Artifacts panel. Its `key` is the artifact's id for life: a later result with the same key replaces it (older ones show as replaced) and keeps its title unless given a new one; `details.artifactHide: <key>` hides every version. The user's rename and delete are log entries too (`runtime.renameArtifact`, `hideArtifact`). `render_artifact` mints the key and checks it against `ctx.artifacts()`; a result with no key gets its card id as the key. Both are derived from the run log when the chat view is built, so a rewind undoes them and nothing needs cleanup. `terminate: true` ends the run.
- `gate` returns what the approval policy sees, or null. Anything that changes the world on the user's behalf should return `connection-write`; `human` always asks.
- Keep descriptions short; every tool's schema is sent on every request.
- Add a test under `app/test/` using the fake runtime and box (`app/test/helpers/fakeRuntime.ts`).

## Runtime adapters

`app/src/runtime/port.ts` is the contract. To add one (for example plain Pi or eve):

1. Create `app/src/runtime/<name>/` and implement `AgentRuntime` there. Only that folder may import the runtime's packages (`app/test/runtime/boundaries.test.ts` checks it). Convert `ToolSpec`s with the same rules as `piDurable/tools.ts` (gate inside execution; `report_blocked` terminates).
2. Derive `ChatView` from your store. Status comes from run state, a pending approval, and whether the run ended unanswered.
3. Point `app/test/runtime/helpers.ts` at your factory and run `bun test app/test/runtime/` from the repo root. The contract cases (idempotent submit, steer, reject when busy, stop, approvals across a restart, equal live and reloaded views, a killed process finishing on restart) must pass unchanged. Fix the adapter, not the test.
4. Record the runtime on the session (`sessions.runtime`) so existing chats keep using theirs; `app/src/runtime/index.ts` is the only place that picks one.

A new runtime also needs its own store. The plan's fallbacks (Pi with a Cortex-owned log, a slimmer Cortex loop) are in `claude-plans/next-design.md`.
