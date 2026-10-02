# Extending Cortex

Skills are how Cortex grows new abilities at runtime. The agent proposes one, you approve it on `/skills`, it's live on the very next message.

## Anatomy

A skill is a directory (not a single file — so a skill with real logic isn't forced into one file).

| File | Required? | Purpose |
|---|---|---|
| `index.ts` | Required | Exports `TOOLS` (and `REQUIRES.secrets`/`REQUIRES.optionalSecrets` if it needs vault access, `REQUIRES.hosts` to declare which hosts it talks to) |
| `SKILL.md` | Optional | Usage notes for the agent — see below |

Supporting `.ts` modules can sit alongside `index.ts` freely — `index.ts` just needs to export `TOOLS`.

## `index.ts`

```ts
import { z } from "zod";

export const REQUIRES = { secrets: ["MY_API_KEY"] };

export const TOOLS = [
  {
    name: "my_tool",
    description: "One-liner for the agent's tool list. Args: arg (string): meaning.",
    inputSchema: z.object({ arg: z.string() }),
    trust: "sandboxed", // "sandboxed" = effects stay inside this session's own sandbox, never gated; "egress" = crosses the sandbox's network boundary, classified per call
    execute: async ({ arg }) => {
      // ...
    },
  },
];
```

`name`, `description`, `inputSchema`, `trust`, `execute` are all required on every tool — `trust` isn't optional, it must be explicitly `"sandboxed"` or `"egress"`.

`"sandboxed"` means the tool's effects stay inside the session's own disposable sandbox (or app-local, session-scoped storage) — not "doesn't happen to touch the network." A tool that fetches weather for a city or reads the user's own calendar feed is `"sandboxed"` even though both call out to an external URL: nothing changes as a result, and no data leaves toward anywhere but back into the agent's context. A tool that delivers an email or posts data somewhere crosses the sandbox's network boundary with a real-world effect and is `"egress"` — classified on destination+payload before it runs, even if the destination is the user's own inbox.

Fetch secrets at call time, never at module load. The `../../../` import path assumes this skill's `index.ts` sits at the same depth under the repo root as the real install (`data/skills/<name>/index.ts`, which Dockerfile.app's `CORTEX_SKILLS_ACTIVE_DIR` always points at) — a skill loaded from anywhere else at a different depth (a scratch copy for manual testing, say) will fail to resolve this import with a plain "Cannot find module" error. That's expected, not a bug to work around; keep skill directories under this repo's own tree at the standard depth.

```ts
import { getSecret } from "../../../app/src/skills/getSecret.ts";

async function myTool({ arg }) {
  const key = await getSecret("MY_API_KEY");
  // ...
}
```

`REQUIRES.secrets` are required: `getSecret()` throws if the name isn't set in the vault, so use it for a secret the skill can't function without. `REQUIRES.optionalSecrets` are optional: read them with `getOptionalSecret()`, which returns `undefined` instead of throwing when unset, for a secret the skill should degrade gracefully without:

```ts
import { getSecret, getOptionalSecret } from "../../../app/src/skills/getSecret.ts";

export const REQUIRES = { secrets: ["MY_API_KEY"], optionalSecrets: ["MY_OPTIONAL_KEY"] };

async function myTool({ arg }) {
  const key = await getSecret("MY_API_KEY"); // throws if unset
  const extra = await getOptionalSecret("MY_OPTIONAL_KEY"); // undefined if unset
  if (extra) {
    // enable the optional behavior
  }
  // ...
}
```

Both functions only return a value for names listed in this skill's own `REQUIRES.secrets`/`REQUIRES.optionalSecrets` — an undeclared name is denied even if it exists in the vault, and calling `getSecret()` on a name declared only in `optionalSecrets` is also denied (use `getOptionalSecret()` for it instead). Neither function is callable from the model directly — only from already-loaded, approved skill code. The `/skills` page shows required and optional secrets separately, so a human reviewer can tell at a glance which ones actually block the skill from working. Every successful resolution also appends a `secret.used` audit event (name, skill, timestamp), visible on the Vault page under that key.

`REQUIRES.hosts` declares which hosts this skill's code talks to — `REQUIRES = { secrets: ["MY_API_KEY"], hosts: ["api.example.com"] }`. This is a claim by you, the skill's author, shown on the review card next to the declared secrets; nothing in the runtime checks or restricts against it. The review card also statically scans your source for `fs`/`net`/`child_process` imports, `eval`/`new Function`, and literal URLs whose host isn't in this list — a best-effort heuristic, not a guarantee.

## `SKILL.md`

Optional. Add one when a tool's `description` alone won't cover what the agent needs to use it well — a skill whose tool descriptions are already self-sufficient doesn't need one.

Progressive disclosure, same as Anthropic's Agent Skills convention: a tool's own `description` (always sent with every run) is the cheap "discovery" layer, and `SKILL.md` is the "activation" layer — the agent fetches it on demand, via the built-in `read_skill_notes` tool, only when a tool's description alone isn't enough. When a skill has a `SKILL.md`, `loadSkill()` appends a pointer to `read_skill_notes` onto each of its tools' descriptions automatically, so you don't need to write that pointer yourself. It's also shown to the human reviewer on `/skills`.

This is separate from, and complementary to, `run/systemPrompt.ts`'s system prompt (see AGENTS.md's gotcha on it): that one is small, global, and the same on every run regardless of which skills are loaded — identity, the user, trust tiers, Memory, connected services. `SKILL.md` stays per-skill and unprompted-by-default, fetched only when a specific skill's tool descriptions alone don't cover what the agent needs. Neither one is "the" way context reaches the model; they cover different scopes.

```markdown
# My Skill

Use this when [trigger]. Explain any nuance the tool descriptions alone don't cover.
```

## Skills vs. MCP servers

These are two separate extension mechanisms — don't blur them. A **skill** is locally-authored TypeScript that goes through propose → review → hash-pinned approve (`app/src/skills/`); it's for logic that lives in this repo. An **MCP server** is a remote connector configured through the registry (`app/src/mcp/registry.ts`, `oauth.ts`, `config.toml` + Vault, the `/mcp` UI) — `mcpToolsToToolDefs` already turns its tools into `ToolDef`s natively, with OAuth (including PKCE + dynamic client registration, for servers that support it) or a static Vault-secret header as the two auth modes. A skill that just wraps `connectMcpServer` for some remote server is not a supported pattern — it duplicates what the registry does, gets a weaker trust model (one fixed tier for every tool the server exposes, versus MCP's own per-server gating), and gives the skill-review flow a whole new mixed-trust case ("is this proposal really just local code, or does it reach out to a third party?") that it wasn't designed to catch.

## Complete example — tool-only

```
hello_skill/
└── index.ts
```

```ts
import { z } from "zod";

export const TOOLS = [
  {
    name: "greet",
    description: "Greet someone. Args: name (string).",
    inputSchema: z.object({ name: z.string() }),
    trust: "sandboxed",
    execute: async ({ name }) => `Hello, ${name}!`,
  },
];
```

## Complete example — guidance + secret

```
weather_skill/
├── SKILL.md   # "Use this when the user asks about weather. Ask for a city if not given."
└── index.ts   # get_weather tool, REQUIRES = { secrets: ["WEATHER_API_KEY"] }
```

## Lifecycle

1. **Propose** — the agent (or you, by hand) writes files to `data/skills-proposed/<name>/`.
2. **Review** — `/skills` shows the full source and a diff against any existing approved version, highlighting new `getSecret()` calls, plus declared `REQUIRES.hosts` and any static red flags (see above).
3. **Approve** — the whole tree is hashed; the hash and declared `REQUIRES.secrets`/`REQUIRES.hosts` are recorded; the tree moves to `data/skills/<name>/`.
4. **Load** — on boot (and on every subsequent load), the on-disk tree is re-hashed and compared against the recorded hash. A mismatch — including a hand-edited file after approval — refuses to load the skill rather than silently running edited code.

For security rules and gotchas, see AGENTS.md.
