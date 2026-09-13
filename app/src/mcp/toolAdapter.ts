import { jsonSchema } from "ai";
import type { ToolDef } from "../run/loop.ts";
import type { ToolTrust } from "@cortex/shared";
import { type McpToolInfo, callMcpTool } from "./client.ts";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { McpToolOverride } from "./registry.ts";

// Adapts an MCP server's tools into the same ToolDef shape built-in and skill tools use.
// `trust` defaults to "egress" (classified per call) since an MCP call is a real outbound call to
// a third-party server by definition — see mcp/registry.ts's defaultSafe handling for the opt-out.
export function mcpToolsToToolDefs(
  client: Client,
  tools: McpToolInfo[],
  opts: { trust?: ToolTrust; namePrefix?: string; perTool?: Record<string, McpToolOverride> } = {}
): ToolDef[] {
  return tools
    // Applied on t.name — the server's own bare name, BEFORE namePrefix is applied below — since
    // that's what opts.perTool is keyed on (mcp/registry.ts's McpServerEntry.tools) and what a
    // user actually sees/toggles per tool, regardless of whether this server's names get prefixed
    // for exposure to the model.
    .filter((t) => (opts.perTool?.[t.name]?.enabled ?? true) !== false)
    .map((t) => ({
      // The prefix is exposed-name only — execute() below always calls the MCP server with
      // t.name, the server's own unprefixed name, since that's the only name it recognizes.
      name: opts.namePrefix ? `${opts.namePrefix}_${t.name}` : t.name,
      description: t.description,
      inputSchema: jsonSchema(t.inputSchema as Record<string, unknown>),
      trust: opts.perTool?.[t.name]?.trust ?? opts.trust ?? "egress",
      execute: (args: unknown) => callMcpTool(client, t.name, args),
    }));
}
