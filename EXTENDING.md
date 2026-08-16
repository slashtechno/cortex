# Extending Cortex

Skills are how Cortex grows new abilities at runtime. The agent proposes one, you approve it on `/skills`, it's live on the very next message.

## Anatomy

A skill is a directory (not a single file — so a skill with real logic isn't forced into one file).

| File | Required? | Purpose |
|---|---|---|
| `index.ts` | Required | Exports `TOOLS` (and `REQUIRES.secrets` if it needs vault access) |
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
    capability: null, // null = safe, always available; a string = gated bucket in ask mode
    execute: async ({ arg }) => {
      // ...
    },
  },
];
```

`name`, `description`, `inputSchema`, `capability`, `execute` are all required on every tool — `capability` isn't optional, it must be explicitly `null` (safe) or a bucket name string (gated).

Fetch secrets at call time, never at module load:

```ts
import { getSecret } from "../../../app/src/skills/getSecret.ts";

async function myTool({ arg }) {
  const key = await getSecret("MY_API_KEY");
  if (!key) return "Error: MY_API_KEY not set. Add it in Vault.";
  // ...
}
```

`getSecret()` only returns a value for names listed in this skill's own `REQUIRES.secrets` — an undeclared name is denied even if it exists in the vault, and the function itself is only callable from already-loaded, approved skill code (never from the model directly).

## `SKILL.md`

Optional. Add one when a tool's `description` alone won't cover what the agent needs to use it well — a skill whose tool descriptions are already self-sufficient doesn't need one.

Progressive disclosure, same as Anthropic's Agent Skills convention: a tool's own `description` (always sent with every run) is the cheap "discovery" layer, and `SKILL.md` is the "activation" layer — the agent fetches it on demand, via the built-in `read_skill_notes` tool, only when a tool's description alone isn't enough. When a skill has a `SKILL.md`, `loadSkill()` appends a pointer to `read_skill_notes` onto each of its tools' descriptions automatically, so you don't need to write that pointer yourself. It's also shown to the human reviewer on `/skills`.

```markdown
# My Skill

Use this when [trigger]. Explain any nuance the tool descriptions alone don't cover.
```

## Skills vs. MCP servers

These are two separate extension mechanisms — don't blur them. A **skill** is locally-authored TypeScript that goes through propose → review → hash-pinned approve (`app/src/skills/`); it's for logic that lives in this repo. An **MCP server** is a remote connector configured through the registry (`app/src/mcp/registry.ts`, `oauth.ts`, `config.toml` + Vault, the `/mcp` UI) — `mcpToolsToToolDefs` already turns its tools into `ToolDef`s natively, with OAuth (including PKCE + dynamic client registration, for servers that support it) or a static Vault-secret header as the two auth modes. A skill that just wraps `connectMcpServer` for some remote server is not a supported pattern — it duplicates what the registry does, gets a weaker capability model (one bucket for every tool the server exposes, versus MCP's own gating), and gives the skill-review flow a whole new mixed-trust case ("is this proposal really just local code, or does it reach out to a third party?") that it wasn't designed to catch.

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
    capability: null,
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
2. **Review** — `/skills` shows the full source and a diff against any existing approved version, highlighting new `getSecret()` calls.
3. **Approve** — the whole tree is hashed; the hash and declared `REQUIRES.secrets` are recorded; the tree moves to `data/skills/<name>/`.
4. **Load** — on boot (and on every subsequent load), the on-disk tree is re-hashed and compared against the recorded hash. A mismatch — including a hand-edited file after approval — refuses to load the skill rather than silently running edited code.

For security rules and gotchas, see AGENTS.md.
