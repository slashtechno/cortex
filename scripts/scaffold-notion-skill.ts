// One-off scaffolding script — proposes a Notion connector skill built on
// the Phase 10 MCP client primitive. Left as PROPOSED, not approved: it
// needs a real Notion MCP server URL and API token, which only the user can
// provide (official Notion MCP: https://developers.notion.com/docs/mcp,
// typically https://mcp.notion.com/mcp with an OAuth-issued token, or a
// self-hosted community server). Nothing here is fabricated as "working" —
// review it, fill in NOTION_MCP_URL/NOTION_TOKEN in the vault, then approve
// via the skills UI once Phase 9's review page exists, or approveSkill()
// directly for now.
const { proposeSkill } = await import("../app/src/skills/propose.ts");

const INDEX_TS = `
import { connectMcpServer, listMcpTools } from "../../../app/src/mcp/client.ts";
import { mcpToolsToToolDefs } from "../../../app/src/mcp/toolAdapter.ts";
import { getSecret } from "../../../app/src/skills/getSecret.ts";

// Declared here, not hardcoded: which secrets this skill needs from the
// vault before it can connect. Nothing in this file can read a secret it
// didn't declare (see app/src/skills/getSecret.ts's enforcement).
export const REQUIRES = { secrets: ["NOTION_MCP_URL", "NOTION_TOKEN"] };

// Tools are resolved lazily on first call, not at module load — module load
// happens at boot for every approved skill, and Notion's MCP server
// shouldn't need to be reachable just to start cortex.
let cachedTools = null;

async function getTools() {
  if (cachedTools) return cachedTools;
  const url = await getSecret("NOTION_MCP_URL");
  const token = await getSecret("NOTION_TOKEN");
  const client = await connectMcpServer({ url, headers: { Authorization: \`Bearer \${token}\` } });
  const mcpTools = await listMcpTools(client);
  // capability: "notion_write" — gated in ask mode, same as any other
  // capability bucket; Notion's own MCP server doesn't carry cortex's
  // notion of "safe vs unsafe", so every tool from it is treated as unsafe
  // by default here. Split into notion_read/notion_write per tool name if
  // the server's actual tool list makes that distinction meaningful.
  cachedTools = mcpToolsToToolDefs(client, mcpTools, { capability: "notion_write" });
  return cachedTools;
}

// TOOLS must be a static array for the registry to load at boot, but the
// underlying MCP connection is lazy — this proxy tool fans out to the real
// tool by name once the model actually calls it. Simpler alternative once
// this is live: replace with the real per-tool list after confirming what
// the Notion MCP server actually exposes.
export const TOOLS = [
  {
    name: "notion_action",
    description: "Placeholder — replace with the real Notion MCP tool list once NOTION_MCP_URL/NOTION_TOKEN are set. See SKILL.md.",
    inputSchema: { type: "object", properties: { action: { type: "string" }, args: { type: "object" } } },
    capability: "notion_write",
    execute: async (args) => {
      const tools = await getTools();
      const target = tools.find((t) => t.name === args.action);
      if (!target) throw new Error(\`Unknown Notion MCP tool: \${args.action}. Available: \${tools.map(t=>t.name).join(", ")}\`);
      return target.execute(args.args);
    },
  },
];
`.trim();

const SKILL_MD = `---
name: notion
description: Read/write access to Notion via its MCP server.
---

# Notion connector

**Not yet live.** Before approving this skill:

1. Get a Notion MCP server URL and token — the official integration is
   documented at https://developers.notion.com/docs/mcp (typically
   \`https://mcp.notion.com/mcp\` with an OAuth-issued token), or point at a
   self-hosted community Notion MCP server if you prefer.
2. Add \`NOTION_MCP_URL\` and \`NOTION_TOKEN\` to the vault.
3. Review \`index.ts\` — once real, replace the \`notion_action\` placeholder
   with the actual tool list the server exposes (call \`listMcpTools\` once
   manually and hardcode the real tools, rather than the fan-out proxy).
4. Approve via the skills review UI.

Until then this skill is a scaffold, not a working connector.
`;

async function main() {
  await proposeSkill("notion", { "index.ts": INDEX_TS, "SKILL.md": SKILL_MD });
  console.log("Proposed 'notion' skill at data/skills-proposed/notion/ — needs your MCP URL + token before approval.");
}

main();
