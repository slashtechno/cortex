# Extending Cortex

Skills are how Cortex grows new abilities at runtime. The agent proposes one, you approve it on `/skills`, it's live on the very next message.

## Anatomy

A skill is a directory (not a single file — so a skill with real logic isn't forced into one file). It needs at least:

| File | Purpose |
|---|---|
| `index.ts` | Exports `TOOLS` (and `REQUIRES.secrets` if it needs vault access) |
| `SKILL.md` | Guidance text for the agent's system prompt |

Supporting `.ts` modules can sit alongside `index.ts` freely — `index.ts` just needs to export `TOOLS`.

## `index.ts`

```ts
export const REQUIRES = { secrets: ["MY_API_KEY"] };

export const TOOLS = [
  {
    name: "my_tool",
    description: "One-liner for the agent's tool list. Args: arg (string): meaning.",
    inputSchema: { type: "object", properties: { arg: { type: "string" } }, required: ["arg"] },
    capability: null, // null = safe, always available; a string = gated bucket in ask mode
    execute: async ({ arg }) => {
      // ...
    },
  },
];
```

`name`, `description`, `inputSchema`, `execute` are required on every tool. `capability` defaults to `null`.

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

Guidance injected into the system prompt for sessions in a mode that can use this skill's tools:

```markdown
# My Skill

Use this when [trigger]. Explain any nuance the tool descriptions alone don't cover.
```

## MCP-backed skills

Core ships only an MCP client primitive (`app/src/mcp/client.ts`, `toolAdapter.ts`); connector wiring (Notion, Google Calendar, Gmail read-only, etc.) is a skill built on top of it, not core code. See `scripts/scaffold-notion-skill.ts` for a worked example — the pattern there: declare the MCP server's URL/token as `REQUIRES.secrets`, resolve tools lazily behind a stable proxy tool (so the skill doesn't need the remote server reachable just to load at boot), and gate the resulting tools behind a capability bucket since the remote server has no notion of Cortex's safe/unsafe distinction.

## Complete example — tool-only

```
hello_skill/
└── index.ts
```

```ts
export const TOOLS = [
  {
    name: "greet",
    description: "Greet someone. Args: name (string).",
    inputSchema: { type: "object", properties: { name: { type: "string" } } },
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
