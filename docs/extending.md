# Extending Cortex

A skill adds tools at runtime. The agent proposes one with `propose_skill`, a human approves it on `/skills`, and its tools are available on the next message.

| Piece | Where | Notes |
|---|---|---|
| Proposed skills | `data/skills-proposed/<name>/` | Awaiting review. Nothing in here runs. |
| Approved skills | `data/skills/<name>/` | Hash-checked on every load. |
| Built-in examples | `app/builtin-skills/deliver_email_to_self/`, `app/builtin-skills/ics_calendar/` | Staged as pending proposals at first boot. A human still approves each. |
| Code | `app/src/skills/` | Propose, approve, load, `getSecret`. |

## Layout

A skill is a directory. Name: letters, digits, `_` and `-`, starting with a letter or digit, at most 64 characters.

| File | Required | Purpose |
|---|---|---|
| `index.ts` | yes | Exports `TOOLS`, and `REQUIRES` if the skill needs secrets or declares hosts. |
| `SKILL.md` | no | Usage notes the agent reads on demand. |
| other `.ts` files | no | Imported from `index.ts`. Split a large skill the way `deliver_email_to_self` does (`imap.ts`, `render.ts`, `message.ts`). |

`propose_skill` takes the whole file set as `{ "relative/path": "content" }` and must include `index.ts`. Proposing an existing name replaces every file and sends the skill back for approval, so call `read_skill_files` first and resend the files you want to keep.

## Tools

```ts
import { z } from "zod";

export const TOOLS = [
  {
    name: "greet",
    description: "Greet someone. Args: name (string).",
    inputSchema: z.object({ name: z.string() }),
    trust: "sandboxed",
    execute: async ({ name }: { name: string }) => `Hello, ${name}!`,
  },
];
```

All five fields are required. `inputSchema` is a zod schema. Approval fails if it cannot be converted to JSON Schema.

`trust` is explicit on every tool:

| Value | Meaning | Checked |
|---|---|---|
| `"sandboxed"` | Effects stay inside this session's sandbox or app-local, session-scoped storage. | Never gated. |
| `"egress"` | Crosses the network boundary with a real-world effect: sends an email, posts data, writes to a remote service. | Classified on destination and payload before every call. A flagged call pauses for human approval. |

Reading from a URL changes nothing, so fetching weather or a calendar feed is `"sandboxed"`. Delivering an email is `"egress"` even when the destination is the user's own inbox, unless the recipient is fixed in code and never a model argument (`deliver_email_to_self` does this and is `"sandboxed"`).

Tool results become durable events. Return data, never secret values.

## Secrets

Declare secrets in `REQUIRES` and read them at call time, never at module load. Skills run inside the `app` process, so the import path is relative to the repo root: `data/skills/<name>/index.ts` reaches `app/src` through `../../../`. A copy kept anywhere else will not resolve it. For the same reason `CORTEX_DATA_DIR` must sit directly under the repo root.

```ts
import { getSecret, getOptionalSecret } from "../../../app/src/skills/getSecret.ts";

export const REQUIRES = {
  secrets: ["MY_API_KEY"],          // getSecret() throws if unset
  optionalSecrets: ["MY_REGION"],   // getOptionalSecret() returns undefined if unset
  hosts: ["api.example.com"],       // the author's claim, shown on the review card
};

async function call() {
  const key = await getSecret("MY_API_KEY");
  const region = await getOptionalSecret("MY_REGION");
}
```

- A name must be declared to be read. An undeclared name is denied even if it exists in the vault.
- `getSecret()` on an optional name is denied. Use `getOptionalSecret()`.
- A name cannot be in both lists, and cannot start with `mcp_oauth_state:` or `exec_env:`.
- Neither function is callable by the model.
- Every successful read adds a `secret.used` event, shown on the Vault page under that key.
- Do not keep a secret in a variable that outlives the call, write it to a file, or return it. Stored events are scrubbed of vault values as a backstop, not as a design.

`REQUIRES.hosts` is not enforced. Approval records the declared hosts, and the review card shows them next to the secrets.

For fetching URLs, `safeFetch` in `../../../app/src/net/safeFetch.ts` checks every hop against the private-network blocklist. `ics_calendar` uses it.

## `SKILL.md`

Add one only when the tool descriptions do not tell the agent enough: when to use the skill, setup steps, nuances.

When a skill has a `SKILL.md`, loading appends a pointer to `read_skill_notes` onto each tool description, so the file is read on demand and never added to the system prompt. The human reviewer also sees it on `/skills`.

```markdown
# My skill

Use this when [trigger]. Explain what the tool descriptions do not.
```

## Lifecycle

1. Propose: the agent writes files to `data/skills-proposed/<name>/`. The agent can only propose, never install.
2. Review: `/skills` shows every file, the declared secrets and hosts, and static red flags.
3. Approve: the tree is re-hashed, the module is imported and validated, the secrets and hosts are recorded, and the tree moves to `data/skills/<name>/`. Reject deletes the proposal.
4. Load: every load re-hashes the directory and compares it to the recorded hash. A mismatch, including a hand edit after approval, refuses to load the skill. `/skills` flags it, and the repair action re-approves the files on disk.
5. Change: deactivate, edit, and reactivate approved skills from `/skills`. Edits are validated before they replace the live files, and reactivation re-checks the hash. Delete needs the skill deactivated first.

Red flags are a text scan of the source, not a parser, and nothing is blocked by them. They list imports of `fs`, `net` and `child_process`, `Bun.spawn`, `Bun.$`, `Bun.file`, `Bun.write`, `process.env`, dynamic `import()`, `eval`, `new Function`, and literal URLs whose host is not in `REQUIRES.hosts`.

## Skills and MCP servers

A skill is local TypeScript reviewed and hash-pinned by a human. An MCP server is a remote connector configured on the `/mcp` page (`app/src/mcp/`), authenticated with OAuth or a static header held in the vault. Its tools are converted to `ToolDef`s with per-server trust.

Do not wrap an MCP server in a skill. It duplicates the registry, gives every tool one fixed trust value, and gives the review flow a mixed local and third-party case it does not check for.
