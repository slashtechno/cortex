// Proposes Calendar and Gmail connector skills, same pattern as Notion
// (scripts/scaffold-notion-skill.ts) — left PROPOSED, not approved, since
// each needs the user's real MCP server URL + OAuth token before it's a
// working integration, not a template.
const { proposeSkill } = await import("../app/src/skills/propose.ts");

function makeSkill(opts: {
  name: string;
  urlSecretName: string;
  tokenSecretName: string;
  capability: string;
  docsUrl: string;
  defaultUrlHint: string;
  description: string;
}) {
  const INDEX_TS = `
import { connectMcpServer, listMcpTools } from "../../../app/src/mcp/client.ts";
import { mcpToolsToToolDefs } from "../../../app/src/mcp/toolAdapter.ts";
import { getSecret } from "../../../app/src/skills/getSecret.ts";

export const REQUIRES = { secrets: ["${opts.urlSecretName}", "${opts.tokenSecretName}"] };

let cachedTools = null;

async function getTools() {
  if (cachedTools) return cachedTools;
  const url = await getSecret("${opts.urlSecretName}");
  const token = await getSecret("${opts.tokenSecretName}");
  const client = await connectMcpServer({ url, headers: { Authorization: \`Bearer \${token}\` } });
  const mcpTools = await listMcpTools(client);
  cachedTools = mcpToolsToToolDefs(client, mcpTools, { capability: "${opts.capability}" });
  return cachedTools;
}

// Placeholder proxy tool — replace with the real per-tool list once the
// server is actually reachable and you've confirmed what it exposes (call
// listMcpTools once manually, per SKILL.md).
export const TOOLS = [
  {
    name: "${opts.name}_action",
    description: "Placeholder — replace with the real ${opts.name} MCP tool list once ${opts.urlSecretName}/${opts.tokenSecretName} are set. See SKILL.md.",
    inputSchema: { type: "object", properties: { action: { type: "string" }, args: { type: "object" } } },
    capability: "${opts.capability}",
    execute: async (args) => {
      const tools = await getTools();
      const target = tools.find((t) => t.name === args.action);
      if (!target) throw new Error(\`Unknown ${opts.name} MCP tool: \${args.action}. Available: \${tools.map(t=>t.name).join(", ")}\`);
      return target.execute(args.args);
    },
  },
];
`.trim();

  const SKILL_MD = `---
name: ${opts.name}
description: ${opts.description}
---

# ${opts.name} connector

**Not yet live.** Before approving this skill:

1. Get an MCP server URL and token — see ${opts.docsUrl} (${opts.defaultUrlHint}).
2. Add \`${opts.urlSecretName}\` and \`${opts.tokenSecretName}\` to the vault (Settings → Vault).
3. Review \`index.ts\` — once real, replace the \`${opts.name}_action\` placeholder
   with the actual tool list the server exposes.
4. Approve via the Skills review page.

Until then this skill is a scaffold, not a working connector.
`;

  return { INDEX_TS, SKILL_MD };
}

async function main() {
  const calendar = makeSkill({
    name: "gcal",
    urlSecretName: "GCAL_MCP_URL",
    tokenSecretName: "GCAL_TOKEN",
    capability: "calendar_write",
    docsUrl: "https://developers.google.com/calendar/api or a community Google Calendar MCP server",
    defaultUrlHint: "no single canonical URL — depends which server you choose",
    description: "Read/write access to Google Calendar via its MCP server.",
  });
  await proposeSkill("gcal", { "index.ts": calendar.INDEX_TS, "SKILL.md": calendar.SKILL_MD });
  console.log("Proposed 'gcal' skill.");

  const gmail = makeSkill({
    name: "gmail",
    urlSecretName: "GMAIL_MCP_URL",
    tokenSecretName: "GMAIL_TOKEN",
    capability: "email_read", // read-only per the user's stated use case — never email_send
    docsUrl: "https://developers.google.com/gmail/api or a community Gmail MCP server",
    defaultUrlHint: "read-only scope only — this skill is scaffolded for email_read, not email_send",
    description: "Read-only access to Gmail via its MCP server.",
  });
  await proposeSkill("gmail", { "index.ts": gmail.INDEX_TS, "SKILL.md": gmail.SKILL_MD });
  console.log("Proposed 'gmail' skill (read-only capability, matching the stated use case).");
}

main();
